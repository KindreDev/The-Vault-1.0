/**
 * Device Service — singleton that owns the Buttplug client (v4 API),
 * pattern engine, funscript player, ramp mode, scheduler, and Edge Mode.
 *
 * Buttplug v4 API key differences from v2/v3:
 *  - OutputCmd messages (the SDK's runOutput helpers send `Value: [n]`, which
 *    Intiface v4 rejects — commands here are built by hand with `Value: n`)
 *  - client.devices is a Map<index, ButtplugClientDevice>
 *  - OutputType.HwPositionWithDuration for linear/stroker devices
 */
// The Buttplug client is only needed for Intiface, so it loads on first
// connect instead of being part of every app start.
let Buttplug = null
const loadButtplug = async () => (Buttplug ||= await import('buttplug'))
import { useDeviceStore, PRESETS } from '../store/deviceStore.js'
import { useFunscriptPlayerStore } from '../store/funscriptPlayerStore.js'
import { NativeSerial, hasNativeSerialBridge, chooseNativeSerialPort } from './nativeSerial.js'
import {
  clamp, nowMs, FunscriptCurve, MediaClock, MotionShaper, mediaObservation, applyAxisSettings,
  normalizeFunscriptActions, sampleFunscriptPosition, SYNC_JUMP_S, HOME_POSITION,
} from './funscriptMotion.js'

// ── Helpers ───────────────────────────────────────────────────────────────────
const store = () => useDeviceStore.getState()

const LAST_DEVICE_PROVIDER_KEY = 'vault_last_device_provider'
const LAST_SERIAL_PORT_KEY = 'vault_last_serial_port'
const DEVICE_PROVIDERS = new Set(['intiface', 'handy', 'serial'])

function readLastDeviceProvider() {
  try {
    const provider = window.localStorage.getItem(LAST_DEVICE_PROVIDER_KEY)
    return DEVICE_PROVIDERS.has(provider) ? provider : null
  } catch (_) {
    return null
  }
}

function rememberLastDeviceProvider(provider) {
  if (!DEVICE_PROVIDERS.has(provider)) return
  try { window.localStorage.setItem(LAST_DEVICE_PROVIDER_KEY, provider) } catch (_) {}
}

function readLastSerialPort() {
  try {
    const value = JSON.parse(window.localStorage.getItem(LAST_SERIAL_PORT_KEY) || 'null')
    return value && typeof value === 'object' ? value : null
  } catch (_) {
    return null
  }
}

function rememberLastSerialPort(info) {
  if (!info) return
  try {
    window.localStorage.setItem(LAST_SERIAL_PORT_KEY, JSON.stringify({
      usbVendorId: info.usbVendorId ?? null,
      usbProductId: info.usbProductId ?? null,
      device: info.device ?? null,
      serialNumber: info.serialNumber ?? null,
    }))
  } catch (_) {}
}

// App-level Handy Developer API key — registered once at user.handyfeeling.com.
// Not a per-user credential; baked into the app so users never need to enter it.
const HANDY_APP_KEY = '1sWGa-ThX~iSFzdMTz9pUXPE18P9tfZB'

// MFP keeps a small, regular update loop and samples a shape-preserving curve
// between authored points. The curve, smoothed media clock and output shaper
// live in funscriptMotion.js so every page-side engine shares one motion model.
const FUNSCRIPT_SERIAL_INTERVAL_MS = 10
const FUNSCRIPT_INTIFACE_INTERVAL_MS = 50
// A Handy resync waits until a seek burst (seek-bar drag, offset clicks) has
// been quiet this long, so the cloud queue never fills with stale requests.
const SEEK_SETTLE_MS = 150
// The independent player's progress UI does not need the device's tick rate.
const UI_TIME_INTERVAL_MS = 125
const HANDY_CLOCK_REFRESH_MS = 5 * 60 * 1000
const textEncoder = new TextEncoder()

export { normalizeFunscriptActions, sampleFunscriptPosition }

// Only a payload-shape rejection means the Intiface bridge needs the legacy
// raw command. A device that drops mid-stream rejects too, and must not switch
// the whole session to unacknowledged output.
// A position command that gets no reply must not wedge the output pump: give
// up waiting and let the next (newer) position go out.
const INTIFACE_ACK_TIMEOUT_MS = 1500

function withTimeout(promise, ms) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Intiface did not acknowledge in time')), ms) }),
  ]).finally(() => clearTimeout(timer))
}

function isIntifaceSchemaError(error) {
  return /unknown variant|unknown field|missing field|invalid type|deserializ|schema/i
    .test(String(error?.message || error || ''))
}

function smoothstep(t) {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

function lerpPattern(a, b, t) {
  return {
    strokeMin: Math.round(a.strokeMin + (b.strokeMin - a.strokeMin) * t),
    strokeMax: Math.round(a.strokeMax + (b.strokeMax - a.strokeMax) * t),
    spm:       Math.round(a.spm       + (b.spm       - a.spm)       * t),
    waveform:  t < 0.5 ? a.waveform : b.waveform,
  }
}

// ── Device Service ────────────────────────────────────────────────────────────
export class DeviceService {
  constructor() {
    this._client         = null
    this._patternTimer   = null
    this._direction      = 1
    this._rampTimer      = null
    this._rampStartTime  = null
    this._schedulerTimer = null
    this._cumTimer       = null

    // Edge Mode — see the Edge Mode section below.
    this._edgeTimer     = null
    this._edgeRampTimer = null
    this._edgeGate      = 1      // 0..1 output gate; 1 = unrestricted
    this._onEdge        = null   // injected reporter, called when an edge fires

    this._finisherActive = false
    this._finisherPrev   = null   // { mode, presetId } to restore when the finisher stops
    this._msgId          = 100   // counter for raw WS message IDs
    // One acknowledged output stream per Intiface device. Keeping only the
    // newest pending point prevents slow websocket/device acknowledgements from
    // building a stale queue behind the video clock.
    this._intifaceOutputPumps = new Map()
    this._intifaceOutputErrorAt = 0
    this._intifaceUseRawPositionFallback = false

    // Per-device linear feature info extracted at connect time
    // Map<deviceIndex, { featureIndex, maxSteps }>
    this._linearFeatures = new Map()

    // Per-device vibrate feature indices extracted at connect time
    // Map<deviceIndex, number[]> — array to support multi-actuator devices (e.g. Lovense Gush)
    this._vibrateFeatures = new Map()

    // Per-device rotate/oscillate feature indices (Kiiroo Onyx/Titan, Vorze
    // Cyclone/UFO, We-Vibe Nova = Rotate; Fun Factory Stronic = Oscillate)
    this._rotateFeatures   = new Map()
    this._oscillateFeatures = new Map()

    // Funscript
    this._funscript       = null
    this._funscriptTimer  = null          // legacy single-axis timer (kept for safety)
    this._funscriptTimers = {}            // multi-axis: { axisId: timeoutId }
    this._funscriptSamplerTimer = null
    this._funscriptSamplerNextAt = null
    this._funscriptSamplerLastWallAt = null
    this._funscriptSamplerLastPositions = {}
    this._funscriptAxesCache = null
    this._funscriptCurvesCache = null
    // MFP-style smoothed video clock + soft sync/speed limit, shared by the
    // page-side engines (Intiface, browser serial, Handy feed, independent).
    this._fsClock         = new MediaClock()
    this._fsClockRevision = undefined
    this._fsShaper        = new MotionShaper()
    this._fsLastKeyframe  = {}
    this._seekSettleTimer = null
    this._autoHomeTimer   = null
    this._videoEventCleanup = null
    this._videoEl         = null
    // Independent player clock. It never receives or owns an HTMLVideoElement.
    this._independentFs   = null
    this._independentFsTimer = null
    this._funscriptOwner  = null          // 'video' | 'independent'
    this._independentFsError = null

    // The Handy REST API v3 (HSP streaming protocol) — gated by firmware v4+,
    // not by hardware generation: an original Handy 1 updated to firmware 4
    // works fine, one still on firmware 3 (Handy 1 or 2) does not.
    this._HANDY_BASE      = 'https://www.handyfeeling.com/api/handy-rest/v3/'
    this._handyCurrentPos = 50   // interpolated position 0-100
    this._handyTargetPos  = 50   // position last requested via _sendLinearHandy
    this._handySpeed      = 0    // units/sec toward _handyTargetPos
    this._handyBuffer      = []  // points queued for the next hsp/add batch
    this._handyFlushInFlight = false
    this._handyTailIndex   = 0   // tailPointStreamIndex — total points sent this stream
    this._handyStreamId    = 0
    this._handyGen         = 0   // bumps on every resync; stale hsp requests are skipped
    this._handyPlaying     = false
    this._handyServerOffset = 0  // client-server clock skew, ms
    this._handyTickTimer   = null
    // Funscript streaming (Handy only) — feeds regular sampled curve points
    // into the HSP buffer instead of coarse authored keyframes.
    this._handyFsTimer     = null
    this._handyFsNextSampleMs = 0
    this._handyFsFinished  = false
    this._handyFsMap       = null  // { wall, videoMs, rate }: video time → device time
    this._handyLastT       = -Infinity  // last queued point time; points must only go forward
    this._handyPriming     = false

    // Direct serial (Web Serial API)
    this._serialPort   = null
    this._serialWriter = null
    this._nativeSerial = null
    this._nativeSerialPlaying = false
    this._serialSettingsUnsubscribe = null
    this._serialPending = new Map()
    this._serialWriteBusy = false
    this._quickTogglePromise = null
    this._quickConnectionDeadline = null
  }

  // ── Connection ──────────────────────────────────────────────────────────────

  async connect() {
    // Mutual exclusion — disconnect other providers first
    const { provider } = store()
    if (provider === 'handy')  await this.disconnectHandy()
    if (provider === 'serial') await this.disconnectSerial()

    const { wsUrl } = store()
    useDeviceStore.setState({ status: 'connecting', errorMsg: null, provider: 'intiface' })
    try {
      await loadButtplug()
      this._client = new Buttplug.ButtplugClient('The Vault')
      this._intifaceUseRawPositionFallback = false

      this._client.addListener('deviceadded',   (dev) => this._onDeviceAdded(dev))
      this._client.addListener('deviceremoved', (dev) => this._onDeviceRemoved(dev))
      this._client.addListener('disconnect', () => {
        this._stopAll()
        useDeviceStore.setState({ status: 'disconnected', devices: [], mode: 'off', provider: null })
      })

      const connector = new Buttplug.ButtplugBrowserWebsocketClientConnector(wsUrl)
      await this._client.connect(connector)
      useDeviceStore.setState({ status: 'connected' })
      rememberLastDeviceProvider('intiface')
      this.startEdgeMode()   // no-op unless Edge Mode was left armed

      // Kick off scanning immediately
      try { await this._client.startScanning() } catch (_) {}

    } catch (err) {
      useDeviceStore.setState({
        status: 'error',
        errorMsg: err.message || 'Could not connect to Intiface Central',
        provider: null,
      })
      this._client = null
    }
  }

  async quickToggleConnection({ timeoutMs = 3000 } = {}) {
    if (this._quickTogglePromise) return this._quickTogglePromise

    this._quickTogglePromise = this._runQuickToggleConnection(timeoutMs)
      .finally(() => { this._quickTogglePromise = null })
    return this._quickTogglePromise
  }

  async _runQuickToggleConnection(timeoutMs) {
    const current = store()
    if (current.status === 'connecting') return { ok: false, reason: 'busy' }

    if (current.status === 'connected' && current.provider) {
      await this._disconnectProvider(current.provider)
      return { ok: true, action: 'disconnected' }
    }

    const provider = readLastDeviceProvider()
    if (!provider) throw new Error('No previously connected device')

    const deadline = Date.now() + timeoutMs
    this._quickConnectionDeadline = deadline
    let timedOut = false
    const connectPromise = provider === 'intiface'
      ? this.connect()
      : provider === 'handy'
      ? this.connectHandy()
      : this.connectSerial({ reusePermission: true })

    // A provider may finish just after the UI timeout. If that happens, tear
    // it down instead of allowing a late reconnect to appear successful.
    void Promise.resolve(connectPromise)
      .then(() => timedOut ? this._disconnectProvider(provider) : undefined)
      .catch(() => {})
      .finally(() => {
        if (this._quickConnectionDeadline === deadline) this._quickConnectionDeadline = null
      })

    const result = await Promise.race([
      connectPromise.then(() => ({ timedOut: false })),
      new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), timeoutMs)),
    ])

    if (result.timedOut) {
      timedOut = true
      // The providers clean up their own live handles. This also prevents a
      // timed-out reconnect from leaving a stale provider marked as active.
      await this._disconnectProvider(provider).catch(() => {})
      const error = new Error('Could not find the last device within 3 seconds')
      useDeviceStore.setState({ status: 'error', errorMsg: error.message, provider: null })
      throw error
    }

    const next = store()
    if (next.status !== 'connected') {
      throw new Error(next.errorMsg || 'Could not reconnect to the last device')
    }
    return { ok: true, action: 'connected', provider }
  }

  async _disconnectProvider(provider) {
    if (provider === 'handy') return this.disconnectHandy()
    if (provider === 'serial') return this.disconnectSerial()
    return this.disconnect()
  }

  async disconnect() {
    this._stopAll()
    if (this._client) {
      try { await this._client.stopAllDevices() } catch (_) {}
      try { await this._client.disconnect() }     catch (_) {}
      this._client = null
    }
    useDeviceStore.setState({ status: 'disconnected', devices: [], mode: 'off', provider: null })
  }

  _onDeviceAdded(dev) {
    const isLinear    = dev.hasOutput(Buttplug.OutputType.HwPositionWithDuration) ||
                        dev.hasOutput(Buttplug.OutputType.Position)
    const isVibrate   = dev.hasOutput(Buttplug.OutputType.Vibrate)
    const isRotate    = dev.hasOutput(Buttplug.OutputType.Rotate)
    const isOscillate = dev.hasOutput(Buttplug.OutputType.Oscillate)

    // Rebuild this device's feature maps from scratch. 'deviceadded' can fire
    // again for a device that's already known (rescan / reconnect), and the old
    // code appended — which is why servers saw the same FeatureIndex repeated
    // several times in one command.
    this._linearFeatures.delete(dev.index)
    this._vibrateFeatures.delete(dev.index)
    this._rotateFeatures.delete(dev.index)
    this._oscillateFeatures.delete(dev.index)

    // Extract feature info for the output path. Scalar actuators carry their
    // own step count: Buttplug values are integer steps in the device's own
    // range, NOT a 0–1 fraction.
    const outputTypes = []
    const addScalar = (map, featIdx, spec) => {
      const list = map.get(dev.index) || []
      if (list.some(f => f.featureIndex === featIdx)) return
      list.push({ featureIndex: featIdx, maxSteps: spec?.Value?.[1] ?? 100 })
      map.set(dev.index, list)
    }

    for (const [featIdx, feat] of dev.features) {
      const raw = feat._feature?.Output
      if (!raw) continue
      outputTypes.push(...Object.keys(raw))
      if (raw.HwPositionWithDuration && !this._linearFeatures.has(dev.index)) {
        this._linearFeatures.set(dev.index, {
          featureIndex: featIdx,
          maxSteps: raw.HwPositionWithDuration.Value?.[1] ?? 99,
        })
      }
      if (raw.Vibrate   !== undefined) addScalar(this._vibrateFeatures,   featIdx, raw.Vibrate)
      if (raw.Rotate    !== undefined) addScalar(this._rotateFeatures,    featIdx, raw.Rotate)
      if (raw.Oscillate !== undefined) addScalar(this._oscillateFeatures, featIdx, raw.Oscillate)
    }

    useDeviceStore.setState({
      devices: [
        ...store().devices.filter(d => d.index !== dev.index),
        {
          name: dev.name,
          index: dev.index,
          canLinear: isLinear,
          canVibrate: isVibrate,
          canRotate: isRotate,
          canOscillate: isOscillate,
          outputTypes: [...new Set(outputTypes)],
        },
      ],
    })
  }

  _onDeviceRemoved(dev) {
    const pump = this._intifaceOutputPumps.get(dev.index)
    if (pump) {
      pump.cancelled = true
      pump.pending = null
      this._intifaceOutputPumps.delete(dev.index)
    }
    this._linearFeatures.delete(dev.index)
    this._vibrateFeatures.delete(dev.index)
    this._rotateFeatures.delete(dev.index)
    this._oscillateFeatures.delete(dev.index)
    useDeviceStore.setState({
      devices: store().devices.filter(d => d.index !== dev.index),
    })
  }

  // Returns linear/stroker devices from the live client
  _getLinearDevices() {
    if (!this._client) return []
    return [...this._client.devices.values()].filter(d =>
      d.hasOutput(Buttplug.OutputType.HwPositionWithDuration) || d.hasOutput(Buttplug.OutputType.Position)
    )
  }

  // Returns a human-readable list of output types for all connected devices (for error messages)
  _describeDevices() {
    if (!this._client) return 'none'
    return [...this._client.devices.values()].map(d => {
      const types = []
      for (const feat of d.features.values()) {
        const raw = feat._feature?.Output
        if (raw) types.push(...Object.keys(raw))
      }
      return `${d.name} [${types.join(', ') || 'no outputs'}]`
    }).join(' | ') || 'no devices'
  }

  _sendLinear(posPercent, durationMs) {
    // ── Edge Mode gate ────────────────────────────────────────────────────────
    // Applied before provider routing so every device path is gated equally.
    // A fully closed gate sends nothing at all — the device simply holds its
    // last commanded position, which resumes instantly on release.
    const gate = this._edgeGate
    if (gate <= 0) return
    if (gate < 1 && store().mode === 'funscript') {
      // A funscript is locked to the video timeline, so it cannot be slowed
      // without desyncing. Damp the stroke toward the midpoint instead: same
      // rhythm, smaller movement.
      posPercent = 50 + (posPercent - 50) * gate
    }
    // Soft sync and auto-home start from what the device was last told.
    this._fsShaper.record('L0', posPercent)

    // ── Provider routing ──────────────────────────────────────────────────────
    const { provider } = store()
    if (provider === 'handy')  { this._sendLinearHandy(posPercent, durationMs);  return }
    if (provider === 'serial') { this._sendLinearSerial(posPercent, durationMs); return }

    // ── Apply stroke limiter globally ─────────────────────────────────────────
    // strokeFloor / strokeCeiling constrain ALL device movement, regardless of
    // mode (freestyle, funscript, cum, test). posPercent is always 0-100.
    const { strokeFloor, strokeCeiling } = store()
    const limitedPercent = strokeFloor + (strokeCeiling - strokeFloor) * (posPercent / 100)

    const pos = clamp(limitedPercent / 100, 0, 1)
    // The sampler already controls cadence. Do not stretch short authored
    // segments to 50ms; that makes fast strokes visibly lag and pile up.
    const dur = Math.max(1, Math.round(durationMs))
    for (const dev of this._getLinearDevices()) {
      const info = this._linearFeatures.get(dev.index)
      if (!info) continue
      const steps = Math.round(info.maxSteps * pos)
      this._queueIntifacePosition(dev, info.featureIndex, steps, dur)
    }

    // Drive non-linear actuators: map stroke-limited position → intensity.
    // Devices that also support linear are skipped (they already received a position command).
    this._sendScalarActuator(this._vibrateFeatures,   pos, 'Vibrate')
    this._sendScalarActuator(this._rotateFeatures,    pos, 'Rotate')
    this._sendScalarActuator(this._oscillateFeatures, pos, 'Oscillate')
  }

  // The Buttplug client owns message ids, response matching, and the exact
  // OutputCmd schema. MFP also waits for each output command to be accepted
  // before advancing its fixed output loop. Use a latest-value pump here so a
  // busy device cannot play a backlog of old positions after a fast segment.
  _queueIntifacePosition(dev, featureIndex, steps, durationMs) {
    const duration = Math.max(1, Math.round(durationMs))
    if (this._intifaceUseRawPositionFallback) {
      this._rawSend({
        OutputCmd: {
          Id: this._msgId++,
          DeviceIndex: dev.index,
          FeatureIndex: featureIndex,
          Command: { HwPositionWithDuration: { Value: Math.round(steps), Duration: duration } },
        },
      })
      return
    }
    let pump = this._intifaceOutputPumps.get(dev.index)
    if (!pump) {
      pump = { active: false, pending: null, cancelled: false }
      this._intifaceOutputPumps.set(dev.index, pump)
    }
    pump.cancelled = false
    pump.pending = {
      featureIndex,
      steps: Math.round(steps),
      duration,
    }
    if (pump.active) return
    pump.active = true
    void this._drainIntifacePosition(dev, pump)
  }

  async _drainIntifacePosition(dev, pump) {
    try {
      while (!pump.cancelled && pump.pending) {
        const command = pump.pending
        pump.pending = null
        const feature = dev.features?.get(command.featureIndex)
        if (!feature || !feature.hasOutput(Buttplug.OutputType.HwPositionWithDuration)) break
        try {
          // Not feature.runOutput(DeviceOutput.HwPositionWithDuration.steps()):
          // buttplug-js 4.0.2 serialises that as `Value: [steps]`, and Intiface
          // v4's schema only accepts a bare number, so every stroke was rejected
          // ("Got invalid messages … Value … Type Number"). The server can't
          // even read the Id of a message it fails to validate, so no reply came
          // back and the await hung. Send the correct shape through the client
          // ourselves — it still assigns the Id and waits for the Ok.
          await withTimeout(feature.sendMsgExpectOk({
            OutputCmd: {
              Id: 1,
              DeviceIndex: dev.index,
              FeatureIndex: command.featureIndex,
              Command: { HwPositionWithDuration: { Value: command.steps, Duration: command.duration } },
            },
          }), INTIFACE_ACK_TIMEOUT_MS)
        } catch (err) {
          // A disconnected device can reject while the sampler is still alive;
          // keep the player running. Only a payload-shape rejection means an
          // older Intiface bridge that needs the legacy raw command — anything
          // else must not disable acknowledged output for the whole session.
          if (isIntifaceSchemaError(err)) {
            this._intifaceUseRawPositionFallback = true
            this._rawSend({
              OutputCmd: {
                Id: this._msgId++,
                DeviceIndex: dev.index,
                FeatureIndex: command.featureIndex,
                Command: { HwPositionWithDuration: { Value: command.steps, Duration: command.duration } },
              },
            })
          }
          // Avoid flooding the console every tick.
          const now = Date.now()
          if (now - this._intifaceOutputErrorAt > 1000) {
            this._intifaceOutputErrorAt = now
            console.warn('Intiface position command failed', err)
          }
        }
      }
    } finally {
      pump.active = false
      const isCurrent = this._intifaceOutputPumps.get(dev.index) === pump
      if (!isCurrent || pump.cancelled || !pump.pending) {
        if (isCurrent) this._intifaceOutputPumps.delete(dev.index)
      } else {
        pump.active = true
        void this._drainIntifacePosition(dev, pump)
      }
    }
  }

  // Send a scalar intensity command (pos is 0.0–1.0, already stroke-limited) to
  // devices exposing the given actuator type that are NOT also linear
  // (e.g. pure vibrators, Kiiroo Onyx/Titan rotate sleeves, Fun Factory Stronic oscillators).
  //
  // Two things this has to get right, both of which used to be wrong:
  //  · The message is OutputCmd. ScalarCmd was removed in the current Buttplug
  //    message spec — servers reject the whole payload with
  //    "unknown variant `ScalarCmd`", so nothing moved at all.
  //  · Value is an integer step in the feature's own range, not a 0–1 fraction.
  //    Every device advertises its own step count, so 0.5 meant "step 0" (off)
  //    on hardware that steps 0–20.
  _sendScalarActuator(featureMap, pos, actuatorType) {
    const storeDevs = store().devices
    const frac = clamp(pos, 0, 1)
    for (const [devIndex, feats] of featureMap) {
      const d = storeDevs.find(sd => sd.index === devIndex)
      if (d?.canLinear) continue  // linear device already handled
      for (const f of feats) {
        this._rawSend({
          OutputCmd: {
            Id: this._msgId++,
            DeviceIndex: devIndex,
            FeatureIndex: f.featureIndex,
            Command: { [actuatorType]: { Value: Math.round(f.maxSteps * frac) } },
          },
        })
      }
    }
  }

  // Silence every non-linear actuator by commanding intensity 0.
  //
  // Stopping used to mean "stop sending commands", which is only correct for a
  // stroker: a linear device holds its position, which is what you want on
  // pause. A vibrator holds its last *intensity* — so stopping left it buzzing
  // at a fixed level forever, and the only way out was unplugging it.
  //
  // Linear devices are deliberately left alone here: they keep their position,
  // matching how every other script player behaves.
  //
  // This goes out over _rawSend rather than the SDK's stopAllDevices() for the
  // same reason every other command in this file does — the SDK emits a payload
  // shape Intiface v4 rejects outright, and the rejection is invisible because
  // it is swallowed by the caller's catch.
  _stopScalarActuators() {
    if (store().provider !== 'intiface') return   // Handy + serial are linear-only
    const maps = [
      [this._vibrateFeatures,   'Vibrate'],
      [this._rotateFeatures,    'Rotate'],
      [this._oscillateFeatures, 'Oscillate'],
    ]
    const storeDevs = store().devices
    for (const [featureMap, actuatorType] of maps) {
      for (const [devIndex, feats] of featureMap) {
        const d = storeDevs.find(sd => sd.index === devIndex)
        if (d?.canLinear) continue   // stroker — holds position, must not be zeroed
        for (const f of feats) {
          this._rawSend({
            OutputCmd: {
              Id: this._msgId++,
              DeviceIndex: devIndex,
              FeatureIndex: f.featureIndex,
              Command: { [actuatorType]: { Value: 0 } },
            },
          })
        }
      }
    }
  }

  // Stop outputs without stopping discovery, input subscriptions, the client,
  // or the Intiface WebSocket. A global StopCmd can make some device/server
  // combinations effectively disappear until a full reconnect, so emergency
  // stop is deliberately scoped per connected device.
  _stopIntifaceOutputs() {
    if (store().provider !== 'intiface' || !this._client) return
    for (const pump of this._intifaceOutputPumps.values()) {
      pump.cancelled = true
      pump.pending = null
    }
    this._intifaceOutputPumps.clear()
    for (const dev of this._client.devices.values()) {
      this._rawSend({
        StopCmd: {
          Id: this._msgId++,
          DeviceIndex: dev.index,
          FeatureIndex: undefined,
          Inputs: false,
          Outputs: true,
        },
      })
    }
  }

  // ── Test stroke ─────────────────────────────────────────────────────────────

  // Send raw WS message bypassing the SDK (for fallback/debug)
  _rawSend(msg) {
    const ws = this._client?._connector?._ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify([msg]))
      return true
    } catch (err) {
      console.warn('Intiface command failed', err)
      return false
    }
  }

  async testStroke() {
    if (store().status !== 'connected') return
    this.pauseIndependentFunscript({ home: false })
    this._cancelAutoHome()
    this._stopFunscriptPlayer()
    this._funscriptOwner = null
    if (store().mode === 'funscript') useDeviceStore.setState({ mode: 'off' })
    const { provider } = store()

    if (provider === 'handy' || provider === 'serial') {
      const dur = 700
      this._sendLinear(100, dur)
      await new Promise(r => setTimeout(r, dur + 100))
      this._sendLinear(0, dur)
      return
    }

    // Intiface: verify we have at least one compatible device
    const hasLinear    = this._getLinearDevices().length > 0
    const hasVibrate   = this._vibrateFeatures.size > 0
    const hasRotate    = this._rotateFeatures.size > 0
    const hasOscillate = this._oscillateFeatures.size > 0
    if (!hasLinear && !hasVibrate && !hasRotate && !hasOscillate) {
      throw new Error(`No compatible devices detected. Connected: ${this._describeDevices()}`)
    }
    // _sendLinear routes to linear, vibrate-only, rotate-only, and oscillate-only devices in one call
    const dur = 700
    this._sendLinear(100, dur)
    await new Promise(r => setTimeout(r, dur + 100))
    this._sendLinear(0, dur)
  }

  // ── Emergency stop ──────────────────────────────────────────────────────────

  async stop() {
    this._stopAll()
    // Emergency stop disarms Edge Mode too — leaving the toggle lit while the
    // engine is dead would be a lie, and a stray edge must not restart output.
    if (store().edgeModeEnabled) useDeviceStore.getState().setEdgeModeEnabled(false)
    const { provider } = store()
    if (provider === 'intiface' && this._client) {
      // stopAllDevices() alone was not enough — see _stopScalarActuators.
      this._stopIntifaceOutputs()
    } else if (provider === 'serial') {
      // Stop holds the last sampled position. Disconnect is a separate action.
      if (this._nativeSerial) await this._nativeSerial.stop().catch(() => {})
      this._serialPending.clear()
    }
    useDeviceStore.setState({ mode: 'off' })
  }

  // ── Freestyle mode ──────────────────────────────────────────────────────────

  startFreestyle() {
    if (store().status !== 'connected') return
    this.pauseIndependentFunscript({ home: false })
    this._cancelAutoHome()
    this._stopFunscriptPlayer()
    this._funscriptOwner = null
    useDeviceStore.setState({ mode: 'freestyle' })
    this._stopPatternEngine()
    this._startPatternEngine()
    if (store().rampEnabled)      this._startRamp()
    if (store().schedulerEnabled) this._startScheduler()
    // Edge Mode is deliberately NOT started here — it spans every mode and is
    // armed on connect, so leaving freestyle must not disarm it.
  }

  stopFreestyle() {
    this._stopPatternEngine()
    if (this._nativeSerial) void this._nativeSerial.stop().catch(() => {})
    this._stopRamp()
    this._stopScheduler()
    // Killing the engine stops new commands but leaves a vibrator running at
    // whatever intensity it last received. Silence it explicitly.
    this._stopScalarActuators()
    useDeviceStore.setState({ mode: 'off' })
  }

  // ── Pattern engine ──────────────────────────────────────────────────────────

  _startPatternEngine() {
    this._stopPatternEngine()
    this._direction = 1
    this._patternTick()
  }

  _stopPatternEngine() {
    clearTimeout(this._patternTimer)
    this._patternTimer = null
  }

  _patternTick() {
    if (store().mode !== 'freestyle') return

    const pattern  = store().getEffectivePattern()
    const variance = store().variance        // 0–100
    // Edge Mode slows freestyle by stretching each half-stroke. The tick timer
    // uses the same stretched value, so the engine stays in step with itself.
    const gate     = clamp(this._edgeGate, 0.05, 1)
    const halfDur  = Math.round(60000 / pattern.spm / 2 / gate)
    const spread   = (pattern.strokeMax - pattern.strokeMin) * variance / 100

    // At variance=0 always hits exact endpoints; higher variance picks a
    // random landing anywhere within the inward spread from each endpoint.
    const targetPos = this._direction === 1
      ? pattern.strokeMax - Math.random() * spread
      : pattern.strokeMin + Math.random() * spread

    this._sendLinear(targetPos, halfDur)
    this._direction *= -1
    this._patternTimer = setTimeout(() => this._patternTick(), halfDur)
  }

  // ── Ramp mode ───────────────────────────────────────────────────────────────

  _startRamp() {
    this._stopRamp()
    this._rampStartTime = Date.now()
    this._rampTick()
  }

  _stopRamp() {
    clearTimeout(this._rampTimer)
    this._rampTimer = null
    this._rampStartTime = null
    useDeviceStore.setState({ rampProgress: 0 })
  }

  _rampTick() {
    const s = store()
    if (!s.rampEnabled || s.mode !== 'freestyle') return

    const elapsed = (Date.now() - this._rampStartTime) / 1000
    const total   = s.rampDurationMin * 60
    const t       = clamp(elapsed / total, 0, 1)

    useDeviceStore.setState({ rampProgress: t })

    const startP = PRESETS.find(p => p.id === s.rampStartPreset) || PRESETS[0]
    const endP   = PRESETS.find(p => p.id === s.rampEndPreset)   || PRESETS[PRESETS.length - 2]
    const interp = lerpPattern(startP, endP, t)
    useDeviceStore.setState({ customPattern: interp, activePresetId: 'custom' })

    if (t >= 1) { this._stopRamp(); return }
    this._rampTimer = setTimeout(() => this._rampTick(), 2000)
  }

  // ── Pattern scheduler ────────────────────────────────────────────────────────

  _startScheduler() {
    this._stopScheduler()
    useDeviceStore.setState({ schedulerStep: 0 })
    this._runSchedulerStep()
  }

  _stopScheduler() {
    clearTimeout(this._schedulerTimer)
    this._schedulerTimer = null
  }

  _runSchedulerStep() {
    const s = store()
    if (!s.schedulerEnabled || s.mode !== 'freestyle' || !s.schedulerSteps.length) return
    const step = s.schedulerSteps[s.schedulerStep]
    if (!step) return
    useDeviceStore.setState({ activePresetId: step.presetId })
    this._schedulerTimer = setTimeout(() => {
      const next = (store().schedulerStep + 1) % store().schedulerSteps.length
      useDeviceStore.setState({ schedulerStep: next })
      this._runSchedulerStep()
    }, step.durationMin * 60 * 1000)
  }

  // Play the scheduler queue once (linear, no loop) then stop the device.
  playSchedulerOnce() {
    if (store().status !== 'connected') return
    const steps = store().schedulerSteps
    if (!steps.length) return

    this._stopPatternEngine()
    this._stopScheduler()
    this._stopRamp()
    useDeviceStore.setState({ mode: 'freestyle', schedulerRunningOnce: true, schedulerStep: 0 })
    this._startPatternEngine()
    this._runSchedulerOnce(0)
  }

  _runSchedulerOnce(stepIdx) {
    if (!store().schedulerRunningOnce) return
    const steps = store().schedulerSteps
    if (stepIdx >= steps.length) {
      useDeviceStore.setState({ schedulerRunningOnce: false })
      this.stop()
      return
    }
    const step = steps[stepIdx]
    useDeviceStore.setState({ activePresetId: step.presetId, schedulerStep: stepIdx })
    this._schedulerTimer = setTimeout(
      () => this._runSchedulerOnce(stepIdx + 1),
      step.durationMin * 60 * 1000,
    )
  }

  stopSchedulerOnce() {
    useDeviceStore.setState({ schedulerRunningOnce: false })
    this._stopScheduler()
    this.stop()
  }

  // ── Edge Mode ─────────────────────────────────────────────────────────────
  //
  // Arms a repeating cycle: wait a (random or fixed) interval, then cut or damp
  // device output for a (random or fixed) hold, then release and re-arm.
  //
  // The cut is applied as a single output gate (`_edgeGate`, 0..1) read by
  // _sendLinear, rather than by swapping patterns like the old edging assist
  // did. That is what lets it work in every mode:
  //   • freestyle — the gate stretches stroke durations, so the device slows
  //   • funscript — the script is locked to the video and cannot be slowed, so
  //     the gate damps stroke amplitude toward the midpoint instead
  //   • gate 0    — nothing is sent at all; the device holds where it is
  //
  // Every edge also credits whatever is on screen (see _reportEdge).

  startEdgeMode() {
    this._stopEdgeMode()
    // An edge is a thing the device does. With nothing connected there is
    // nothing to cut, so arming would just award XP for imaginary edges.
    if (!store().edgeModeEnabled || store().status !== 'connected') return
    useDeviceStore.setState({ edgeSessionCount: 0 })
    this._scheduleEdge()
  }

  _stopEdgeMode() {
    clearTimeout(this._edgeTimer)
    clearInterval(this._edgeRampTimer)
    this._edgeTimer     = null
    this._edgeRampTimer = null
    this._setEdgeGate(1)
    useDeviceStore.setState({ edgeActive: false, edgeNextAt: null })
  }

  // Public — the UI toggle and the hotkey both go through here.
  setEdgeMode(enabled) {
    useDeviceStore.getState().setEdgeModeEnabled(enabled)
    if (enabled) this.startEdgeMode()
    else         this._stopEdgeMode()
  }

  _scheduleEdge() {
    const s       = store()
    const waitSec = s.rollEdgeInterval()
    useDeviceStore.setState({ edgeActive: false, edgeNextAt: Date.now() + waitSec * 1000 })
    this._edgeTimer = setTimeout(() => this._fireEdge(), waitSec * 1000)
  }

  _fireEdge() {
    const s = store()
    if (!s.edgeModeEnabled) { this._stopEdgeMode(); return }

    this._setEdgeGate(s.edgeActionMode === 'slow'
      ? clamp(s.edgeSlowPercent / 100, 0, 1)
      : 0)

    // The Handy streams funscripts server-side and never passes through
    // _sendLinear, so its already-queued points have to be re-cut by hand.
    if (s.provider === 'handy' && s.mode === 'funscript') this._handyEdgeHold()

    useDeviceStore.setState({
      edgeActive: true,
      edgeNextAt: null,
      edgeSessionCount: s.edgeSessionCount + 1,
    })
    this._reportEdge()

    const holdMs = s.rollEdgeDuration() * 1000
    this._edgeTimer = setTimeout(() => this._releaseEdge(), holdMs)
  }

  _releaseEdge() {
    const s = store()
    const isHandyScript = s.provider === 'handy' && s.mode === 'funscript'

    // A script resumes mid-stroke; never release faster than the soft-sync
    // window, or a strong stroker jolts back to full amplitude.
    const rampSec = s.mode === 'funscript' && !isHandyScript
      ? Math.max(s.edgeRampBackSec, s.motion?.syncSeconds || 0)
      : s.edgeRampBackSec
    if (rampSec <= 0) {
      this._setEdgeGate(1)
      if (isHandyScript) this._handyEdgeHold()
      useDeviceStore.setState({ edgeActive: false })
      this._scheduleEdge()
      return
    }

    // Ease output back up rather than snapping, so the return isn't a jolt.
    const start = this._edgeGate
    const t0    = Date.now()
    clearInterval(this._edgeRampTimer)
    this._edgeRampTimer = setInterval(() => {
      const t = clamp((Date.now() - t0) / (rampSec * 1000), 0, 1)
      this._setEdgeGate(start + (1 - start) * t)
      if (t >= 1) {
        clearInterval(this._edgeRampTimer)
        this._edgeRampTimer = null
        this._setEdgeGate(1)
      }
    }, 100)

    // One re-cut at the start of the ramp clears the flatlined points already
    // on the device; from there each 250ms feed tick picks up the rising gate
    // on its own, so the ramp costs no extra round-trips.
    if (isHandyScript) this._handyEdgeHold()

    useDeviceStore.setState({ edgeActive: false })
    this._scheduleEdge()
  }

  // Credit every image currently on screen. Injected by the app at startup so
  // the device service stays free of API and store imports.
  _reportEdge() {
    try { this._onEdge?.() } catch (_) {}
  }

  setEdgeReporter(fn) { this._onEdge = fn }

  _setEdgeGate(value) {
    this._edgeGate = value
    if (this._nativeSerialPlaying) this._nativeSerial?.update({ gate: value })
  }

  // ── Funscript mode ──────────────────────────────────────────────────────────

  loadFunscript(funscriptData, videoEl) {
    this._detachVideoEvents()
    this._funscript = funscriptData
    this._funscriptAxesCache = null
    this._funscriptCurvesCache = null
    this._videoEl   = videoEl
    this._attachVideoEvents(videoEl)
    if (store().mode === 'funscript') { this._startFunscriptPlayer(); return }
    // Auto-sync: hand control straight to the device so a funscripted video
    // just works without reaching for the Sync button every time.
    if (store().autoSyncFunscript && store().status === 'connected') {
      this.takeFunscriptControl()
    }
  }

  // The service listens to the media itself, so seeks, native loop wraps,
  // buffering and speed changes resync every engine without each video
  // surface having to remember to call in. Both HTMLVideoElement and the
  // desktop VLC facade are EventTargets with the same event names.
  _attachVideoEvents(video) {
    if (!video?.addEventListener) return
    const handlers = {
      seeked: () => this.onVideoSeek(),
      ratechange: () => {
        this._fsClock.invalidate()
        // Points already queued on a Handy were timed at the old speed.
        if (store().provider === 'handy') this.onVideoSeek()
        else if (this._nativeSerialPlaying && this._funscriptOwner === 'video' && !video.session) {
          this._nativeSerial?.update({ speed: video.playbackRate || 1 })
        }
      },
      waiting: () => this._fsClock.hold(true),
      playing: () => this._fsClock.hold(false),
    }
    for (const [type, handler] of Object.entries(handlers)) video.addEventListener(type, handler)
    this._videoEventCleanup = () => {
      for (const [type, handler] of Object.entries(handlers)) video.removeEventListener(type, handler)
    }
  }

  _detachVideoEvents() {
    this._videoEventCleanup?.()
    this._videoEventCleanup = null
  }

  // Lets the video player reflect auto-sync in its Sync button state.
  isFunscriptActive() {
    return store().mode === 'funscript'
  }

  takeFunscriptControl() {
    if (!this._funscript || !this._videoEl) return
    // A video sync explicitly wins device ownership. Keep the independent
    // player's script loaded/paused, but never let two clocks send output.
    this.pauseIndependentFunscript({ home: false })
    this._funscriptOwner = 'video'
    const prev = store().mode
    useDeviceStore.setState({ mode: 'funscript', previousMode: prev })
    this._stopPatternEngine()
    this._startFunscriptPlayer()
  }

  releaseFunscriptControl() {
    if (this._funscriptOwner && this._funscriptOwner !== 'video') return
    this._stopFunscriptPlayer()
    this._funscriptOwner = null
    store().restorePreviousMode()
    if (store().mode === 'freestyle') this._startPatternEngine()
  }

  unloadFunscript() {
    this._detachVideoEvents()
    clearTimeout(this._seekSettleTimer)
    this._seekSettleTimer = null
    if (this._funscriptOwner === 'independent') {
      // The video component may unmount while the independent script keeps
      // playing; clear only its stale references, never the independent clock.
      this._funscript = null
      this._funscriptAxesCache = null
      this._funscriptCurvesCache = null
      this._videoEl = null
      return
    }
    if (this._funscriptOwner && this._funscriptOwner !== 'video') return
    this._stopFunscriptPlayer()
    this._funscript = null
    this._funscriptAxesCache = null
    this._funscriptCurvesCache = null
    this._videoEl   = null
    this._funscriptOwner = null
  }

  _startFunscriptPlayer() {
    this._stopFunscriptPlayer()
    this._cancelAutoHome()
    if (!this._funscript || !this._videoEl || this._funscriptOwner === 'independent') return
    this._fsClock.reset()
    this._fsClockRevision = undefined
    // The Handy streams timestamped points itself; other providers use the
    // regular interpolated sampler below.
    if (store().provider === 'handy') { this._startHandyFsFeed(); return }
    if (this._nativeSerial && store().provider === 'serial') {
      const video = this._videoEl
      if (video.paused || video.ended) return
      this._nativeSerialPlaying = true
      this._nativeSerial.start({
        axes: this._getFunscriptAxes(), owner: 'video', mediaSession: video.session || null,
        startTime: video.currentTime, speed: video.playbackRate || 1, playing: true,
        ...this._nativeSerialParams(),
      })
      // Native VLC is read directly by the output thread. Only HTML video
      // needs occasional clock observations; no per-position bridge traffic.
      if (!video.session) this._funscriptSamplerTimer = setInterval(() => {
        if (!this._videoEl || video.paused || video.ended) { this._stopFunscriptPlayer({ park: true }); return }
        this._nativeSerial.update({ startTime: video.currentTime, speed: video.playbackRate || 1, playing: true })
      }, 100)
      return
    }
    this._startFunscriptSampler()
  }

  // park=true is a pause: auto-home may ease the device to centre afterwards.
  _stopFunscriptPlayer({ park = false } = {}) {
    if (this._nativeSerial && this._funscriptOwner !== 'independent' && this._nativeSerialPlaying) {
      this._nativeSerialPlaying = false
      void this._nativeSerial.stop({ park }).catch(() => {})
    }
    clearTimeout(this._funscriptSamplerTimer)
    clearInterval(this._funscriptSamplerTimer)
    this._funscriptSamplerTimer = null
    this._funscriptSamplerNextAt = null
    this._funscriptSamplerLastWallAt = null
    this._funscriptSamplerLastPositions = {}
    if (this._handyFsTimer) {
      this._stopHandyFsFeed()
      // Points are queued up to 1.5s ahead — without clearing them the device
      // keeps stroking after the video has stopped.
      this._handyFsResync()
    }
  }

  // Normalize the loaded funscript into { axisId: actions[] }. Prefers the
  // backend's `axes` map (multi-axis); falls back to the legacy single-axis
  // `actions` array as L0 so older / single-axis scripts behave exactly as before.
  _getFunscriptAxes() {
    if (this._funscriptAxesCache) return this._funscriptAxesCache
    const f = this._funscript
    if (!f) return {}
    if (f.axes && typeof f.axes === 'object') {
      const out = {}
      for (const [k, v] of Object.entries(f.axes)) {
        const actions = normalizeFunscriptActions(v)
        if (actions.length) out[k] = actions
      }
      if (Object.keys(out).length) {
        this._funscriptAxesCache = out
        return out
      }
    }
    if (Array.isArray(f.actions) && f.actions.length) {
      this._funscriptAxesCache = { L0: normalizeFunscriptActions(f.actions) }
      return this._funscriptAxesCache
    }
    return {}
  }

  // The same axes as precomputed curves for the page-side engines.
  _getFunscriptCurves() {
    if (!this._funscriptCurvesCache) {
      this._funscriptCurvesCache = Object.fromEntries(
        Object.entries(this._getFunscriptAxes()).map(([axis, actions]) => [axis, new FunscriptCurve(actions)]))
    }
    return this._funscriptCurvesCache
  }

  _funscriptOutputInterval() {
    return store().provider === 'serial'
      ? FUNSCRIPT_SERIAL_INTERVAL_MS
      : FUNSCRIPT_INTIFACE_INTERVAL_MS
  }

  _funscriptDirtyThreshold() {
    // Serial output has 0.01-position precision. Buttplug/MFP's output target
    // uses a 0.5-step threshold for a 0..100 script, so retain that bandwidth
    // guard only for the integer-step Intiface path.
    return store().provider === 'serial' ? 0.01 : 0.5
  }

  // Per-video offset plus the active provider's latency compensation. Positive
  // values make the device move earlier.
  _scriptOffsetMs() {
    const s = store()
    return (s.funscriptOffsetMs || 0) + (s.motion?.latencyMs?.[s.provider] || 0)
  }

  // One smoothed clock (MFP two-stage) for whichever engine follows the video.
  // In the desktop app the VLC position only moves every ~100 ms through the
  // bridge; reading it raw made Intiface stair-step and Handy batches jitter.
  _readVideoClock(now = nowMs()) {
    const video = this._videoEl
    if (!video) return null
    const observation = mediaObservation(video, now)
    const rate = observation.rate || video.playbackRate || 1
    if (observation.revision != null && observation.revision !== this._fsClockRevision) {
      // Seek, rate change or loop wrap reported by the VLC side.
      if (this._fsClockRevision !== undefined) this._fsClock.invalidate()
      this._fsClockRevision = observation.revision
    }
    // MFP order: advance to now, then correct toward the observation.
    this._fsClock.advance(now, rate)
    const jump = this._fsClock.observe(observation.time, observation.observedAt, rate, now)
    if (jump) this._fsClock.lastAdvanceAt = now
    return { seconds: this._fsClock.output, jump, rate, stalled: this._fsClock.stalled(now) }
  }

  _startFunscriptSampler() {
    if (store().mode !== 'funscript' || this._funscriptOwner === 'independent' || !this._funscript || !this._videoEl) return
    if (this._videoEl.paused || this._videoEl.ended) return
    const interval = this._funscriptOutputInterval()
    this._funscriptSamplerLastWallAt = null
    this._funscriptSamplerLastPositions = {}
    this._fsLastKeyframe = {}
    this._funscriptSamplerNextAt = nowMs()
    const tick = () => {
      if (this._funscriptSamplerTimer == null) return
      this._tickFunscriptSampler()
      const now = nowMs()
      this._funscriptSamplerNextAt += interval
      // If a tab was suspended or a command callback took too long, resume
      // from the current clock instead of emitting a burst of catch-up ticks.
      if (this._funscriptSamplerNextAt < now - interval) this._funscriptSamplerNextAt = now + interval
      this._funscriptSamplerTimer = setTimeout(tick, Math.max(0, this._funscriptSamplerNextAt - now))
    }
    this._funscriptSamplerTimer = setTimeout(tick, 0)
    this._tickFunscriptSampler()
  }

  _tickFunscriptSampler() {
    if (store().mode !== 'funscript' || this._funscriptOwner === 'independent' || !this._funscript || !this._videoEl) return
    if (this._videoEl.paused || this._videoEl.ended) return

    const now = nowMs()
    const interval = this._funscriptOutputInterval()
    const elapsed = this._funscriptSamplerLastWallAt == null
      ? interval
      : clamp(now - this._funscriptSamplerLastWallAt, 1, 250)
    this._funscriptSamplerLastWallAt = now

    const clock = this._readVideoClock(now)
    if (!clock || clock.seconds == null) return
    const s = store()
    const motion = s.motion
    if (clock.jump > SYNC_JUMP_S) {
      // A seek, start or loop wrap: ease in instead of slamming to the new spot.
      this._fsShaper.beginSync(now, motion.syncSeconds)
      this._fsLastKeyframe = {}
    }
    if (clock.stalled) return  // buffering: hold position

    const timeMs = clock.seconds * 1000 + this._scriptOffsetMs()
    const curves = this._getFunscriptCurves()
    const enabled = s.funscriptAxes || {}
    const threshold = this._funscriptDirtyThreshold()
    const keyframeMode = s.provider === 'intiface' && motion.intifaceMode === 'keyframe'
    for (const axisId in curves) {
      if (enabled[axisId] === false) continue
      const settings = motion.axisSettings[axisId]
      const axisMs = timeMs + (settings?.offsetMs || 0)
      if (keyframeMode && axisId === 'L0') { this._sendKeyframe(curves[axisId], axisMs, clock.rate, settings, motion); continue }
      const raw = curves[axisId].sample(axisMs)
      if (raw == null) continue
      const position = this._fsShaper.shape(axisId, applyAxisSettings(axisId, raw, settings), now, elapsed, motion)

      // Avoid flooding an output with indistinguishable values while still
      // sending the first sample after every seek.
      const previous = this._funscriptSamplerLastPositions[axisId]
      if (previous != null && Math.abs(position - previous) < threshold) continue
      this._sendAxis(axisId, position, elapsed)
      this._funscriptSamplerLastPositions[axisId] = position
    }
  }

  // MFP's "polled" output: send the next authored point once, with the time
  // left until it. Devices that interpolate on their own (and slow links)
  // move more smoothly than with a 20 Hz stream of samples.
  _sendKeyframe(curve, ms, rate, settings, motion) {
    if (curve.length < 2 || ms >= curve.end) return
    const target = ms < curve.start ? 0 : curve.indexAt(ms) + 1
    if (this._fsLastKeyframe.L0 === target) return
    this._fsLastKeyframe.L0 = target
    const position = clamp(applyAxisSettings('L0', curve.values[target], settings), 0, 100)
    let duration = Math.max(1, (curve.times[target] - ms) / (rate || 1))
    const previous = this._fsShaper.sent.L0
    if (motion.speedLimit > 0 && previous != null) {
      duration = Math.max(duration, Math.abs(position - previous) / motion.speedLimit * 1000)
    }
    if (this._fsShaper.syncing && previous != null) {
      // First move after a seek: never faster than the soft-sync window.
      duration = Math.max(duration, motion.syncSeconds * 1000)
      this._fsShaper.sync = null
    }
    this._sendAxis('L0', position, duration)
  }

  // Seek / play / pause all route through _startFunscriptPlayer so the right
  // engine runs for the active provider (Handy streams, everything else samples
  // a regular interpolated clock). _startFunscriptPlayer stops the previous one first.
  onVideoSeek() {
    if (store().provider === 'handy') this._handyLog('video:seek', { time: this._videoEl?.currentTime })
    if (this._funscriptOwner === 'independent') return
    this._fsClock.invalidate()
    const provider = store().provider
    if (provider === 'serial' && this._nativeSerial && this._nativeSerialPlaying && this._funscriptOwner === 'video') {
      // The output thread follows VLC's clock revision on its own; an HTML
      // video only needs the new position. Re-sending the whole script on
      // every seek-bar mousemove was the expensive part.
      const video = this._videoEl
      if (video && !video.session) this._nativeSerial.update({ startTime: video.currentTime, seek: true })
      return
    }
    if (provider === 'handy' && store().mode === 'funscript' && this._funscriptOwner === 'video') {
      // Collapse a seek burst into one resync once it settles. The first seek
      // stops the feed and flushes once; later ones only push the timer back.
      if (!this._seekSettleTimer) this._stopFunscriptPlayer()
      clearTimeout(this._seekSettleTimer)
      this._seekSettleTimer = setTimeout(() => {
        this._seekSettleTimer = null
        if (store().mode === 'funscript' && this._funscriptOwner === 'video') this._startFunscriptPlayer()
      }, SEEK_SETTLE_MS)
      return
    }
    this._stopFunscriptPlayer()
    if (store().mode === 'funscript') this._startFunscriptPlayer()
  }

  // Update the funscript sync offset and re-arm the sampler immediately so the
  // change takes effect without a seek.
  setFunscriptOffset(ms) {
    // Re-sending the same offset must not count as a seek: on The Handy every
    // seek flushes and restarts the stream.
    if ((Number(ms) || 0) === (store().funscriptOffsetMs || 0)) return
    if (store().provider === 'handy') this._handyLog('offset', { ms })
    useDeviceStore.getState().setFunscriptOffset(ms)
    // Native serial picks the new offset up through its store subscription.
    if (this._nativeSerialPlaying && this._funscriptOwner === 'video') return
    this.onVideoSeek()
  }

  onVideoPause() {
    if (store().provider === 'handy') this._handyLog('video:pause', { time: this._videoEl?.currentTime })
    // Stop scheduling future commands. A stroker holds its last position, which
    // is the right behaviour on pause — but a vibrator would hold its last
    // intensity and keep buzzing through the pause, so scalar actuators are
    // zeroed. onVideoPlay() re-arms the scheduler and they pick straight back up.
    if (this._funscriptOwner === 'video' && store().mode === 'funscript') {
      clearTimeout(this._seekSettleTimer)
      this._seekSettleTimer = null
      this._stopFunscriptPlayer({ park: true })
      this._scheduleAutoHome()
    }
    this._stopScalarActuators()
  }

  onVideoPlay() {
    if (store().provider === 'handy') this._handyLog('video:play', { time: this._videoEl?.currentTime, mode: store().mode, owner: this._funscriptOwner })
    // Resume scheduling from the new current time
    if (this._funscriptOwner === 'video' && store().mode === 'funscript') this._startFunscriptPlayer()
  }

  // ── Auto-home (MFP) ─────────────────────────────────────────────────────────
  // After a pause, wait, then ease every axis that moved back to centre. The
  // desktop serial thread does this itself; this covers Intiface strokers and
  // the browser serial fallback. The Handy is left alone. Stop never homes.
  _scheduleAutoHome() {
    this._cancelAutoHome()
    const { provider, motion } = store()
    if (!motion.autoHome.enabled || provider === 'handy' || !provider) return
    if (provider === 'serial' && this._nativeSerial) return
    const from = { ...this._fsShaper.sent }
    if (!Object.keys(from).length) return
    const interval = this._funscriptOutputInterval()
    const duration = motion.autoHome.duration * 1000
    this._autoHomeTimer = setTimeout(() => {
      const start = nowMs()
      const step = () => {
        const progress = duration > 0 ? clamp((nowMs() - start) / duration, 0, 1) : 1
        const eased = smoothstep(progress)
        for (const [axis, value] of Object.entries(from)) {
          this._sendAxis(axis, value + (HOME_POSITION - value) * eased, interval)
        }
        this._autoHomeTimer = progress < 1 ? setTimeout(step, interval) : null
      }
      step()
    }, motion.autoHome.delay * 1000)
  }

  _cancelAutoHome() {
    clearTimeout(this._autoHomeTimer)
    this._autoHomeTimer = null
  }

  // ── Independent funscript player ─────────────────────────────────────────
  // This clock is intentionally separate from the video scheduler above. It
  // consumes an axes/actions payload, emits device commands, and reports time
  // to the persistent UI. No video element, media queue, or panel state enters
  // this path.
  getIndependentFunscriptDuration(payload) {
    const axes = payload?.axes && typeof payload.axes === 'object'
      ? Object.values(payload.axes) : [payload?.actions || []]
    return Math.max(0, ...axes.flat().map(a => Number(a?.at || 0))) / 1000
  }

  getIndependentFunscriptError() { return this._independentFsError }

  _independentAxes(payload) {
    if (payload?.axes && typeof payload.axes === 'object') {
      const axes = {}
      for (const [axis, actions] of Object.entries(payload.axes)) {
        const normalized = normalizeFunscriptActions(actions)
        if (normalized.length) axes[axis] = normalized
      }
      if (Object.keys(axes).length) return axes
    }
    const actions = normalizeFunscriptActions(payload?.actions)
    return actions.length ? { L0: actions } : {}
  }

  // Seconds into the independent script right now (for live previews).
  getIndependentFunscriptTime() {
    const s = this._independentFs
    if (!s) return 0
    const running = !!this._independentFsTimer || (this._nativeSerialPlaying && this._funscriptOwner === 'independent')
    return running ? Math.min(s.duration, this._independentTime(s)) : s.startTime
  }

  startIndependentFunscript(payload, options = {}) {
    this._independentFsError = null
    if (!payload) return false
    // Preview runs the same clock without a device, so a script can be
    // watched (dock stroke preview) before connecting. Output starts on the
    // next tick once a device connects.
    const connected = store().status === 'connected'
    if (!connected && !options.preview) {
      this._independentFsError = 'Connect a device before playing a funscript'
      options.onError?.(this._independentFsError)
      return false
    }
    const axes = this._independentAxes(payload)
    if (!Object.keys(axes).length) {
      this._independentFsError = 'This funscript has no actions'
      options.onError?.(this._independentFsError)
      return false
    }
    // Video sync loses ownership deterministically. Its linked script remains
    // loaded and can be reclaimed by the existing Sync control later.
    if (this._funscriptOwner === 'video') {
      this._stopFunscriptPlayer()
      this._funscriptOwner = null
      useDeviceStore.setState({ mode: 'off' })
    }
    this._stopIndependentFunscriptClock()
    this._stopPatternEngine()
    this._cancelAutoHome()
    this._funscriptOwner = 'independent'
    useDeviceStore.setState({ mode: 'funscript', previousMode: 'off' })

    // payload.duration is seconds (scripts can run for hours); fall back to
    // the last action when it is missing.
    const duration = Number(payload.duration || 0) || this.getIndependentFunscriptDuration(payload)
    const state = {
      axes,
      curves: Object.fromEntries(Object.entries(axes).map(([axis, actions]) => [axis, new FunscriptCurve(actions)])),
      duration,
      // Player/store time is seconds. Funscript action timestamps are ms and
      // are converted only when comparing against this clock.
      startTime: Math.max(0, Number(options.startTime || 0)),
      speed: Math.max(0.25, Math.min(3, Number(options.speed || 1))),
      range: options.range || { min: 0, max: 100 },
      intensity: Math.max(0, Math.min(2, Number(options.intensity ?? 1))),
      axisEnabled: options.axisEnabled || {},
      loop: !!options.loop,
      loopRegion: options.loopRegion || null,
      startedAt: nowMs(),
      lastWallAt: null,
      lastUiAt: 0,
      lastPositions: {},
      onTime: options.onTime,
      onPause: options.onPause,
      onEnd: options.onEnd,
      onError: options.onError,
      paused: false,
      outputting: connected,
    }
    const unsupportedAxes = Object.keys(axes).filter(axis => axis !== 'L0' && store().provider !== 'serial')
    if (unsupportedAxes.length && connected) {
      this._independentFsError = `${store().provider === 'handy' ? 'The Handy' : 'This device'} supports L0 only; ${unsupportedAxes.join(', ')} will be skipped`
      useFunscriptPlayerStore.setState({ compatibilityWarning: this._independentFsError })
    } else {
      useFunscriptPlayerStore.setState({ compatibilityWarning: null })
    }
    this._independentFs = state
    if (connected && this._nativeSerial && store().provider === 'serial') {
      this._nativeSerialPlaying = true
      const params = this._nativeSerialParams()
      this._nativeSerial.start({ ...state, curves: undefined, owner: 'independent',
        onTime: undefined, onPause: undefined, onEnd: undefined, onError: undefined,
        ...params, axes, range: state.range, intensity: state.intensity,
        axisEnabled: state.axisEnabled, offsetMs: 0 })
      return true
    }
    this._fsShaper.beginSync(nowMs(), store().motion.syncSeconds)
    this._runIndependentClock()
    return true
  }

  // Drift-corrected fixed update, same as the video sampler: a late tick never
  // produces a burst of catch-up commands.
  _runIndependentClock() {
    clearTimeout(this._independentFsTimer)
    const interval = this._funscriptOutputInterval()
    let next = nowMs()
    const tick = () => {
      if (this._independentFsTimer == null) return
      this._tickIndependentFunscript()
      if (this._independentFsTimer == null) return
      const now = nowMs()
      next += interval
      if (next < now - interval) next = now + interval
      this._independentFsTimer = setTimeout(tick, Math.max(0, next - now))
    }
    this._independentFsTimer = setTimeout(tick, 0)
    this._tickIndependentFunscript()
  }

  _independentTime(s, now = nowMs()) {
    return s.startTime + ((now - s.startedAt) / 1000) * s.speed
  }

  setIndependentFunscriptParams(patch = {}) {
    const s = this._independentFs
    if (!s) return
    const running = !!this._independentFsTimer || (this._nativeSerialPlaying && this._funscriptOwner === 'independent')
    // While paused, startTime already holds the frozen position.
    const now = running ? this._independentTime(s) : s.startTime
    Object.assign(s, patch)
    if (this._nativeSerial && this._funscriptOwner === 'independent') this._nativeSerial.update(patch)
    if ('speed' in patch) {
      s.startTime = now
      s.startedAt = nowMs()
    }
    if ('speed' in patch || 'range' in patch || 'intensity' in patch) {
      s.lastWallAt = null
      s.lastPositions = {}
    }
  }

  _tickIndependentFunscript() {
    const s = this._independentFs
    if (!s || this._funscriptOwner !== 'independent') return
    const wallNow = nowMs()
    let timeSeconds = this._independentTime(s, wallNow)
    const region = s.loopRegion
    const end = region?.end > region?.start ? region.end : s.duration
    if (timeSeconds >= end) {
      if (s.loop) {
        s.startTime = region?.start >= 0 ? region.start : 0
        s.startedAt = wallNow
        s.lastWallAt = null
        s.lastPositions = {}
        timeSeconds = s.startTime
        this._fsShaper.beginSync(wallNow, store().motion.syncSeconds)
      } else {
        this._stopIndependentFunscriptClock()
        s.onTime?.(s.duration, s.duration)
        s.onEnd?.()
        return
      }
    }
    const interval = this._funscriptOutputInterval()
    const elapsed = s.lastWallAt == null ? interval : clamp(wallNow - s.lastWallAt, 1, 250)
    s.lastWallAt = wallNow
    const connected = store().status === 'connected'
    const motion = store().motion
    if (connected && !s.outputting) {
      // A device connected during a preview: ease into the current position.
      s.outputting = true
      s.lastPositions = {}
      this._fsShaper.beginSync(wallNow, motion.syncSeconds)
    } else if (!connected) {
      s.outputting = false
    }
    const threshold = this._funscriptDirtyThreshold()
    const min = Number(s.range?.min ?? 0), max = Number(s.range?.max ?? 100)
    for (const axis in s.curves) {
      if (s.axisEnabled[axis] === false) continue
      const settings = motion.axisSettings[axis]
      const raw = s.curves[axis].sample(timeSeconds * 1000 + (settings?.offsetMs || 0))
      if (raw == null) continue
      // Same order as the desktop thread: invert, player range, then L0
      // intensity or the axis's own travel window.
      const inverted = settings?.invert ? 100 - raw : raw
      const scaled = min + (max - min) * (inverted / 100)
      const mapped = axis === 'L0'
        ? 50 + (scaled - 50) * s.intensity
        : applyAxisSettings(axis, scaled, settings && { ...settings, invert: false })
      const pos = this._fsShaper.shape(axis, mapped, wallNow, elapsed, motion)
      const previous = s.lastPositions[axis]
      if (previous != null && Math.abs(pos - previous) < threshold) continue
      if (connected) this._sendAxis(axis, pos, elapsed)
      s.lastPositions[axis] = pos
    }
    if (wallNow - s.lastUiAt >= UI_TIME_INTERVAL_MS) {
      s.lastUiAt = wallNow
      s.onTime?.(Math.min(timeSeconds, s.duration), s.duration)
    }
  }

  // home=false when another mode is taking the device over right away.
  pauseIndependentFunscript({ home = true } = {}) {
    const s = this._independentFs
    if (!s) return
    if (this._funscriptOwner === 'independent') {
      if (this._independentFsTimer || this._nativeSerialPlaying) s.startTime = Math.min(s.duration, this._independentTime(s))
      this._stopIndependentFunscriptClock({ park: home })
      s.lastWallAt = null
      s.paused = true
      this._stopScalarActuators()
      if (home) this._scheduleAutoHome()
      s.onTime?.(s.startTime, s.duration)
      s.onPause?.()
    }
  }

  // Independent player time is seconds end-to-end. Action timestamps remain
  // funscript-standard milliseconds, so conversion happens only at the action
  // comparison boundary above.
  seekIndependentFunscript(timeSeconds) {
    if (!this._independentFs) return
    const wasPlaying = !!this._independentFsTimer || this._nativeSerialPlaying
    this._independentFs.startTime = Math.max(0, Math.min(this._independentFs.duration, Number(timeSeconds) || 0))
    this._independentFs.startedAt = nowMs()
    this._independentFs.lastWallAt = null
    this._independentFs.lastPositions = {}
    if (this._nativeSerial) {
      if (wasPlaying) this._nativeSerial.update({ startTime: this._independentFs.startTime })
      return
    }
    if (wasPlaying) this._fsShaper.beginSync(nowMs(), store().motion.syncSeconds)
    if (wasPlaying && !this._independentFsTimer && this._funscriptOwner === 'independent') {
      this._runIndependentClock()
    }
  }

  _stopIndependentFunscriptClock({ park = false } = {}) {
    if (this._nativeSerial && this._funscriptOwner === 'independent' && this._nativeSerialPlaying) {
      this._nativeSerialPlaying = false
      void this._nativeSerial.stop({ park }).catch(() => {})
    }
    clearTimeout(this._independentFsTimer)
    this._independentFsTimer = null
    if (this._independentFs) this._independentFs.lastWallAt = null
  }

  stopIndependentFunscript({ clear = false } = {}) {
    this._stopIndependentFunscriptClock()
    if (this._funscriptOwner === 'independent') {
      this._stopScalarActuators()
      this._funscriptOwner = null
      useDeviceStore.setState({ mode: 'off', previousMode: 'off' })
    }
    if (clear) this._independentFs = null
  }

  // ── Finisher ──────────────────────────────────────────────────────────────
  // Instantly override whatever the device is doing (a running funscript,
  // freestyle, ramp…) and loop a chosen saved pattern until manually stopped.
  // The "press one key and let it take you home" button. Meant to be fired only
  // while a funscript is loaded, but works whenever the device is connected.

  hasFunscriptLoaded() {
    return !!(this._funscript && this._videoEl)
  }

  isFinisherActive() {
    return this._finisherActive
  }

  startFinisher(patternName) {
    if (store().status !== 'connected') return false
    const name    = patternName || store().finisherPatternName
    const pattern = store().savedPatterns.find(p => p.name === name)
    if (!pattern) return false

    // Remember what to return to once the finisher stops.
    this._finisherPrev   = { mode: store().mode, presetId: store().activePresetId }
    this._finisherActive = true

    // Kill every other driver so nothing fights the finisher. Switching to
    // 'freestyle' also neutralises the funscript re-arm paths (they all guard
    // on mode === 'funscript'), so a still-playing video won't tug back control.
    this._stopFunscriptPlayer()
    this.pauseIndependentFunscript({ home: false })
    this._cancelAutoHome()
    this._stopRamp()
    this._stopScheduler()
    clearTimeout(this._cumTimer)

    useDeviceStore.setState({ mode: 'freestyle', activePresetId: `saved_${name}`, finisherActive: true })
    this._startPatternEngine()
    return true
  }

  stopFinisher() {
    if (!this._finisherActive) return
    this._finisherActive = false
    this._stopPatternEngine()

    const prev = this._finisherPrev || { mode: 'off', presetId: 'tease' }
    this._finisherPrev = null
    useDeviceStore.setState({ finisherActive: false, activePresetId: prev.presetId })

    // Return to whatever was running before the finisher, if we still can.
    if (prev.mode === 'funscript' && this._funscript && this._videoEl) {
      this.takeFunscriptControl()
    } else if (prev.mode === 'freestyle') {
      useDeviceStore.setState({ mode: 'freestyle' })
      this._startPatternEngine()
    } else {
      this.stop()   // send device to rest
    }
  }

  // Same key starts and stops. Returns true if it just started.
  toggleFinisher(patternName) {
    if (this._finisherActive) { this.stopFinisher(); return false }
    return this.startFinisher(patternName)
  }

  // ── Arena mode ──────────────────────────────────────────────────────────────
  // The Arena page runs its own stroke loop (components/arena/arenaDevice.js).
  // This section only hands it the device and the shared send path, so the
  // stroke limiter and the Handy / T-Code / Intiface backends stay in one place.

  takeArenaControl() {
    if (store().status !== 'connected') return false
    this.pauseIndependentFunscript({ home: false })
    this._cancelAutoHome()
    this._stopFunscriptPlayer()
    this._funscriptOwner = null
    this._stopPatternEngine()
    this._stopRamp()
    this._stopScheduler()
    clearTimeout(this._cumTimer)
    this._finisherActive = false
    this._finisherPrev   = null
    // The Arena decides every pause itself. Edge Mode re-arms on release.
    this._stopEdgeMode()
    useDeviceStore.setState({ mode: 'arena', finisherActive: false, schedulerRunningOnce: false })
    return true
  }

  arenaStroke(posPercent, durationMs) {
    if (store().mode !== 'arena') return
    this._sendLinear(posPercent, durationMs)
  }

  releaseArenaControl() {
    if (store().mode !== 'arena') return
    this._stopScalarActuators()
    if (this._nativeSerial) void this._nativeSerial.stop().catch(() => {})
    useDeviceStore.setState({ mode: 'off' })
    this.startEdgeMode()
  }

  // ── Cum pattern shortcut ────────────────────────────────────────────────────

  triggerCumPattern(durationSec = 30) {
    const prev = store().activePresetId
    useDeviceStore.setState({ activePresetId: 'cum' })
    clearTimeout(this._cumTimer)
    this._cumTimer = setTimeout(() => {
      useDeviceStore.setState({ activePresetId: prev })
    }, durationSec * 1000)
  }

  // ── Internal: stop everything ───────────────────────────────────────────────

  _stopAll() {
    this._cancelAutoHome()
    clearTimeout(this._seekSettleTimer)
    this._seekSettleTimer = null
    this._stopPatternEngine()
    this._stopFunscriptPlayer()
    this._stopIndependentFunscriptClock()
    if (this._funscriptOwner === 'independent') this._stopScalarActuators()
    this._funscriptOwner = null
    this._stopRamp()
    this._stopScheduler()
    this._stopEdgeMode()
    // Every driver is dead; make sure nothing is still humming on its own.
    this._stopScalarActuators()
    clearTimeout(this._cumTimer)
    this._finisherActive = false
    this._finisherPrev   = null
    useDeviceStore.setState({ schedulerRunningOnce: false, finisherActive: false })
  }

  // ── The Handy REST API v3 (HSP streaming protocol) ──────────────────────────
  // Reference: https://ohdoki.notion.site/Handy-API-v3-ea6c47749f854fbcabcc40c729ea6df4
  // Unlike v2's fire-and-forget HDSP position commands, v3 wants a buffer of
  // future timestamped points streamed ahead of playback. We keep a target
  // position + speed (set by _sendLinearHandy, same call sites as before —
  // patterns, funscript, ramp, scheduler, Edge Mode) and a 100ms tick timer
  // interpolates toward it, queuing points that get flushed to hsp/add in
  // small batches once enough have built up.
  _HANDY_LOOKAHEAD_MS = 900   // points are timestamped this far into the future
  _HANDY_FS_PRIME_MS  = 1000  // script buffered onto the device before video starts
  _HANDY_BATCH_POINTS  = 2    // flush after this many buffered points (~200ms)

  _HANDY_REQUEST_TIMEOUT_MS = 10000 // a hung request must not stall the hsp queue

  // Stream commands (hsp/*) go out strictly one at a time, in call order.
  // Sent in parallel, a flush could overtake the add that follows it and wipe
  // freshly queued strokes, so a video-linked script never started playing.
  //
  // `body` may be a function, evaluated when the request actually goes out, so
  // timestamps and stream indexes are current. Requests tagged with a stream
  // generation are skipped once a resync has superseded them — a seek burst
  // therefore never leaves a backlog of stale adds/plays in the queue.
  _handyRequest(method, path, body, { gen } = {}) {
    const resolveBody = () => (typeof body === 'function' ? body() : body)
    if (!path.startsWith('hsp/')) return this._handySend(method, path, resolveBody())
    const run = (this._handyQueue || Promise.resolve()).then(() => {
      if (gen != null && gen !== this._handyGen) return { skipped: true }
      return this._handySend(method, path, resolveBody())
    })
    this._handyQueue = run.catch(() => {})
    return run
  }

  // ── Handy debug log ─────────────────────────────────────────────────────────
  // A rolling record of every Handy request, the device's replies and the video
  // events around them, so a tester can copy it from Device Control and send it
  // back. Keys are never recorded.
  _handyLog(kind, data = {}) {
    const now = this._handyNow()
    this._handyLogStart ??= now
    const log = this._handyDebug ||= []
    log.push({ ms: Math.round(now - this._handyLogStart), kind, ...data })
    if (log.length > 4000) log.splice(0, log.length - 4000)
  }

  // Device stream time the page expects right now (what hsp/state current_time should be near).
  _handyStreamNow() {
    return Math.round(this._handyNow() - this._handyStreamStartAt)
  }

  clearHandyDebugLog() {
    this._handyDebug = []
    this._handyLogStart = this._handyNow()
  }

  getHandyDebugLog() {
    const s = store()
    const v = this._videoEl
    const header = {
      created: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      provider: s.provider, status: s.status, mode: s.mode, owner: this._funscriptOwner,
      stroke: [s.strokeFloor, s.strokeCeiling], offsetMs: s.funscriptOffsetMs,
      latencyMs: s.motion?.latencyMs, autoSync: s.autoSyncFunscript,
      serverOffsetMs: Math.round(this._handyServerOffset), streamNow: this._handyStreamNow(),
      gen: this._handyGen, playing: this._handyPlaying, maxPoints: this._handyMaxPoints ?? null,
      tailIndex: this._handyTailIndex, feedRunning: !!this._handyFsTimer, priming: this._handyPriming,
      script: this._funscript ? { points: this._getFunscriptAxes().L0?.length || 0 } : null,
      video: v ? { native: !!v.session, paused: v.paused, time: v.currentTime, rate: v.playbackRate, clock: v.clock || null } : null,
      lastError: s.errorMsg,
    }
    const lines = (this._handyDebug || []).map(e => {
      const { ms, kind, ...rest } = e
      return `${String(ms).padStart(8)} ${kind.padEnd(14)} ${JSON.stringify(rest)}`
    })
    return `The Vault — Handy debug log\n${JSON.stringify(header, null, 2)}\n\n${lines.join('\n')}\n`
  }

  _handyLogRequest(path, body, ms, result, error) {
    if (path === 'servertime') return
    const entry = { rtt: Math.round(ms), sentStreamNow: this._handyStreamNow() - Math.round(ms) }
    if (body?.points) {
      const p = body.points
      Object.assign(entry, { n: p.length, firstT: p[0]?.t, lastT: p.at(-1)?.t, flush: !!body.flush, tail: body.tail_point_stream_index })
    } else if (body) Object.assign(entry, body)
    if (path === 'hsp/play' && body?.server_time != null) {
      entry.serverTimeVsEstimate = Math.round(body.server_time - (this._handyNow() - ms + this._handyServerOffset))
    }
    const r = result?.result
    if (r && typeof r === 'object') {
      Object.assign(entry, { state: r.play_state, points: r.points, max: r.max_points, devTime: r.current_time,
        devFirst: r.first_point_time, devLast: r.last_point_time, devTail: r.tail_point_stream_index, stream: r.stream_id })
      entry.pageStreamNow = this._handyStreamNow()
    }
    if (error) entry.error = error
    this._handyLog(path, entry)
  }

  async _handySend(method, path, body) {
    const { handyKey } = store()
    const remaining = this._quickConnectionDeadline == null
      ? this._HANDY_REQUEST_TIMEOUT_MS
      : Math.max(1, this._quickConnectionDeadline - Date.now())
    const controller = new AbortController()
    const abortTimer = setTimeout(() => controller.abort(), remaining)
    const sentAt = this._handyNow()
    try {
      const resp = await fetch(`${this._HANDY_BASE}${path}`, {
        method,
        headers: {
          'Accept': 'application/json',
          'X-Connection-Key': handyKey,
          'X-Api-Key': HANDY_APP_KEY,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      }).catch(error => {
        this._handyLogRequest(path, body, this._handyNow() - sentAt, null, `network: ${error?.name === 'AbortError' ? 'timeout' : error?.message}`)
        throw error
      })
      const data = await resp.json().catch(() => ({}))
      const err  = data.error
      this._handyLogRequest(path, body, this._handyNow() - sentAt, data, (!resp.ok || err) ? `HTTP ${resp.status} ${err?.code ?? ''} ${err?.name ?? ''} ${err?.message ?? ''}`.trim() : null)
      if (!resp.ok || err) {
        if (err?.code === 1001 || err?.name === 'DeviceNotConnected') throw new Error('Device not connected — open The Handy app and pair via Bluetooth or WiFi first')
        if (resp.status === 401) throw new Error('Unauthorized — check your Connection Key')
        throw new Error(err?.message || `HTTP ${resp.status}`)
      }
      return data
    } finally {
      clearTimeout(abortTimer)
    }
  }

  // Monotonic epoch-like milliseconds. Date.now() steps whenever Windows
  // syncs its clock, which would shift every queued point at once.
  _handyNow() {
    return (typeof performance !== 'undefined' && performance.timeOrigin)
      ? performance.timeOrigin + performance.now()
      : Date.now()
  }

  // Client-server clock skew, NTP style: the samples with the shortest round
  // trip have the least asymmetric delay, so only those are averaged.
  // MultiFunPlayer takes 30 samples and trims the extremes; connect stays
  // quick with fewer, and a background refresh refines it.
  async _handyServerTimeOffset(samples = 8) {
    const results = []
    for (let i = 0; i < samples; i++) {
      const t0 = this._handyNow()
      const { server_time } = await this._handySend('GET', 'servertime')
      const t1 = this._handyNow()
      if (Number.isFinite(Number(server_time))) results.push({ rtt: t1 - t0, offset: Number(server_time) - (t0 + t1) / 2 })
    }
    if (!results.length) throw new Error('The Handy server did not report its time')
    results.sort((a, b) => a.rtt - b.rtt)
    const best = results.slice(0, Math.max(1, Math.ceil(results.length / 3)))
    const offset = best.reduce((sum, r) => sum + r.offset, 0) / best.length
    this._handyLog('clock', { samples: results.length, offsetMs: Math.round(offset),
      bestRtt: Math.round(results[0].rtt), worstRtt: Math.round(results.at(-1).rtt) })
    return offset
  }

  // Applies to the next hsp/play (every start, seek and resync issues one).
  async _refreshHandyClock(samples = 24) {
    if (store().provider !== 'handy' || this._handyClockRefreshing) return
    this._handyClockRefreshing = true
    try { this._handyServerOffset = await this._handyServerTimeOffset(samples) }
    catch (_) { /* keep the previous estimate */ }
    finally { this._handyClockRefreshing = false }
  }

  async connectHandy() {
    const { handyKey, provider } = store()
    if (!handyKey.trim()) {
      useDeviceStore.setState({ status: 'error', errorMsg: 'Connection key is required', provider: null })
      return
    }
    // Mutual exclusion
    if (provider === 'intiface') await this.disconnect()
    if (provider === 'serial')   await this.disconnectSerial()

    useDeviceStore.setState({ status: 'connecting', errorMsg: null, provider: 'handy' })
    try {
      await this._handyRequest('PUT', 'hsp/stop').catch(() => {})
      await this._handyRequest('PUT', 'hsp/flush').catch(() => {})
      this._handyLog('connect', {})
      this._handyServerOffset = await this._handyServerTimeOffset()
      this._handyStreamId += 1
      await this._handyRequest('PUT', 'hsp/setup', { stream_id: this._handyStreamId })

      this._handyCurrentPos    = 50
      this._handyTargetPos     = 50
      this._handySpeed         = 0
      this._handyBuffer        = []
      this._handyTailIndex     = 0
      this._handyPlaying       = false
      this._handyStreamStartAt = this._handyNow()

      this._handyTickTimer = setInterval(() => this._handyStreamTick(), 100)

      useDeviceStore.setState({
        status:  'connected',
        devices: [{ name: 'The Handy', index: 0, canLinear: true, canVibrate: false, outputTypes: ['HSP'] }],
      })
      rememberLastDeviceProvider('handy')
      this.startEdgeMode()   // no-op unless Edge Mode was left armed

      // Refine the skew in the background, then keep it fresh: clocks drift
      // over a long session and a sleeping PC can pause the monotonic clock.
      void this._refreshHandyClock()
      clearInterval(this._handyClockTimer)
      this._handyClockTimer = setInterval(() => this._refreshHandyClock(), HANDY_CLOCK_REFRESH_MS)
      if (typeof document !== 'undefined') {
        this._handyVisibility ||= () => { if (document.visibilityState === 'visible') void this._refreshHandyClock(12) }
        document.addEventListener('visibilitychange', this._handyVisibility)
      }
    } catch (err) {
      useDeviceStore.setState({ status: 'error', errorMsg: err.message, provider: null })
    }
  }

  async disconnectHandy() {
    this._stopAll()
    clearInterval(this._handyTickTimer)
    this._handyTickTimer = null
    clearInterval(this._handyClockTimer)
    this._handyClockTimer = null
    if (this._handyVisibility && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._handyVisibility)
    }
    this._handyGen += 1
    try { await this._handyRequest('PUT', 'hsp/stop') } catch (_) {}
    try { await this._handyRequest('PUT', 'hsp/flush') } catch (_) {}
    useDeviceStore.setState({ status: 'disconnected', devices: [], mode: 'off', provider: null })
  }

  // Sets the interpolation target — called from the same sites as before
  // (pattern engine, funscript player, ramp mode, scheduler, Edge Mode).
  // The actual HTTP traffic happens on the tick timer, not here.
  _sendLinearHandy(posPercent, durationMs) {
    const { strokeFloor, strokeCeiling } = store()
    const limited = strokeFloor + (strokeCeiling - strokeFloor) * (posPercent / 100)
    const durSec  = Math.max(0.05, durationMs / 1000)
    this._handySpeed     = (limited - this._handyCurrentPos) / durSec
    this._handyTargetPos = limited
  }

  _handyStreamTick() {
    // While a funscript is streaming, its own feeder owns the buffer. Letting
    // the interpolator push here too would interleave two different timelines
    // into one point stream.
    // A video-linked script owns the device even while paused or priming. Idle
    // points dated ahead of the script's first stroke would leave the device
    // with an out-of-order timeline, and the script would never start.
    if (this._handyFsTimer || this._handyPriming) return
    if (this._funscriptOwner === 'video' && store().mode === 'funscript') return

    const dt    = 0.1   // seconds, matches the 100ms tick interval
    const delta = this._handySpeed * dt
    if (this._handySpeed > 0)      this._handyCurrentPos = Math.min(this._handyTargetPos, this._handyCurrentPos + delta)
    else if (this._handySpeed < 0) this._handyCurrentPos = Math.max(this._handyTargetPos, this._handyCurrentPos + delta)

    const t = Math.round(this._handyNow() - this._handyStreamStartAt) + this._HANDY_LOOKAHEAD_MS
    const x = clamp(Math.round(this._handyCurrentPos), 0, 100)
    if (t <= this._handyLastT) return
    this._handyLastT = t
    this._handyBuffer.push({ t, x })

    if (this._handyBuffer.length >= this._HANDY_BATCH_POINTS) this._handyFlushBuffer()
  }

  // ── Handy funscript streaming ───────────────────────────────────────────────
  //
  // The pattern interpolator samples position every 100ms, which is fine for
  // generated patterns but destroys a funscript. HSP accepts timestamped
  // points, so feed it regular samples of the same MFP-matched PCHIP curve.
  // The 250ms HTTP refill cadence only controls network batching; the device
  // receives 50ms points and interpolates between them on its own clock.
  _startHandyFsFeed() {
    if (store().provider !== 'handy') return
    // primedPlay() starts its own feed once the video rolls; the play event it
    // triggers must not start a second one over the primed points. A feed that
    // is already running is left alone for the same reason.
    if (this._handyPriming || this._handyFsTimer) return
    this._handyLog('feed:start', { paused: this._videoEl?.paused, time: this._videoEl?.currentTime })
    this._handyFsNextSampleMs = null   // start at the live video position
    this._handyFsFinished = false
    this._handyStalled = false
    this._handyFsMap = null
    // Replace whatever the device is playing (idle points, an old script run)
    // with a fresh timeline. The flush is queued ahead of the first add.
    void this._handyFsResync()
    this._handyFsTimer = setInterval(() => this._handyFsFeed(), 250)
    this._handyFsFeed()
  }

  _stopHandyFsFeed() {
    clearInterval(this._handyFsTimer)
    this._handyFsTimer = null
    this._handyFsMap = null
  }

  // ── Primed start ────────────────────────────────────────────────────────────
  //
  // Loads the opening of the script onto the device BEFORE the video rolls, then
  // starts both together. Without it the first strokes are computed for moments
  // only milliseconds away and can land after their due time — the device drops
  // them, and playback opens out of step. Always on for a Handy following a
  // script; every other case falls straight through to a plain play().
  async primedPlay(videoEl) {
    const canPrime = store().provider === 'handy'
      && store().status === 'connected'
      && store().mode === 'funscript'
      && !!this._funscript
    if (!canPrime) { try { await videoEl.play() } catch (_) {} return false }

    const LEAD = this._HANDY_FS_PRIME_MS
    this._handyLog('prime:start', { time: videoEl.currentTime })
    this._handyPriming = true
    useDeviceStore.setState({ priming: true })
    try {
      // Fresh device timeline so nothing queued earlier can bleed into this run
      clearTimeout(this._seekSettleTimer)
      this._seekSettleTimer = null
      this._stopHandyFsFeed()
      await this._handyFsResync()

      // Map the script to a moment LEAD ms from now, then fill the buffer
      // while the video is still paused.
      const rate = videoEl.playbackRate || 1
      this._handyFsMap = { wall: this._handyNow() + LEAD, videoMs: videoEl.currentTime * 1000, rate }
      this._handyFsNextSampleMs = this._handyFsMap.videoMs
      this._handyFsFinished = false
      this._handyStalled = false
      this._handyFsFill(this._handyFsMap.videoMs, this._handyFsMap)

      await new Promise(r => setTimeout(r, LEAD))
      try { await videoEl.play() } catch (err) { this._handyLog('prime:playError', { error: err?.message }) }
      this._handyLog('prime:played', { paused: videoEl.paused, time: videoEl.currentTime })
      // Keep the same map: the live feed carries on from the primed points and
      // only re-maps if the real video clock drifts away from it.
      this._fsClock.reset()
      this._fsClockRevision = undefined
      clearInterval(this._handyFsTimer)
      if (store().provider === 'handy' && store().mode === 'funscript') {
        this._handyFsTimer = setInterval(() => this._handyFsFeed(), 250)
      }
    } finally {
      this._handyPriming = false
      useDeviceStore.setState({ priming: false })
    }
    return true
  }

  // Maps a raw script position through the per-axis settings, the stroke
  // limiter and the Edge Mode gate. Damping is toward the centre of the limited
  // window, so a closed gate parks the device mid-stroke rather than at an
  // arbitrary end of it.
  //
  // Gating amplitude — rather than pausing the stream — is what makes Edge Mode
  // work on a Handy without desyncing: the script keeps streaming in lockstep
  // with the video the whole time, and only the size of the movement changes.
  // A gate of 0 collapses every point to the midpoint, so the device holds
  // still, and release resumes in perfect sync because the timeline was never
  // interrupted.
  _handyScriptPos(rawPos) {
    const { strokeFloor, strokeCeiling, motion } = store()
    const mapped = applyAxisSettings('L0', clamp(rawPos, 0, 100), motion?.axisSettings?.L0)
    const limited = strokeFloor + (strokeCeiling - strokeFloor) * (clamp(mapped, 0, 100) / 100)
    const gate = this._edgeGate
    if (gate >= 1) return clamp(Math.round(limited), 0, 100)
    const mid = (strokeFloor + strokeCeiling) / 2
    return clamp(Math.round(mid + (limited - mid) * gate), 0, 100)
  }

  // Called when the Edge Mode gate opens or closes during Handy funscript
  // playback. Up to HORIZON ms of points are already sitting on the device at
  // the previous amplitude, so without this the edge would take ~1.5s to bite
  // (and just as long to let go). Drop them and re-queue from the current video
  // position, reusing the same flush-and-restart path as a seek.
  async _handyEdgeHold() {
    if (!this._handyFsTimer) return
    await this._handyFsResync()
    // Restart the sampled queue at the live video position with the new gate.
    this._handyFsNextSampleMs = null
    this._handyFsFinished = false
    this._handyFsFeed()
  }

  // Discards queued points on the device and restarts the stream — used on seek,
  // pause and offset changes, where everything already buffered is now wrong.
  // Bumping the generation drops any add/play still waiting in the queue.
  async _handyFsResync() {
    if (store().provider !== 'handy') return
    this._handyLog('resync', { gen: this._handyGen + 1, from: (new Error().stack || '').split(String.fromCharCode(10))[2]?.trim().split(' ')[1] })
    this._handyGen += 1
    this._handyBuffer = []
    this._handyPlaying = false
    this._handyLastT = -Infinity
    // One queued flush covers any number of resyncs before it goes out. A start
    // can resync several times in a row, and on a slow link each extra flush
    // delayed the first strokes by a full round trip.
    const pending = this._handyFlushQueued ||= this._handyRequest('PUT', 'hsp/flush', () => {
      this._handyFlushQueued = null
    }).catch(() => {})
    await pending
  }

  // Queue sampled points from the next unsent video time up to the horizon.
  // `map` ties a video position to a device-stream instant.
  _handyFsFill(videoNow, map) {
    const curve = this._getFunscriptCurves().L0
    if (!curve || !curve.length) return
    const offsetMs = this._scriptOffsetMs() + (store().motion?.axisSettings?.L0?.offsetMs || 0)
    const HORIZON = 2500   // ms of script to stay ahead by; covers slow Bluetooth/cloud round trips
    const rate = map.rate || 1
    // Space points so the unplayed lookahead fills at most half the device
    // buffer; otherwise new points would push out ones not yet played.
    const maxPoints = this._handyMaxPoints || 100
    const step = Math.max(FUNSCRIPT_INTIFACE_INTERVAL_MS, Math.ceil(HORIZON / (maxPoints * 0.5))) * rate
    const streamAt = map.wall - this._handyStreamStartAt
    if (this._handyFsNextSampleMs == null || this._handyFsNextSampleMs < videoNow) this._handyFsNextSampleMs = videoNow
    const horizonEnd = videoNow + HORIZON * rate
    // Video time of the last authored point, so the stream ends exactly on it.
    const scriptEnd = curve.end - offsetMs
    if (scriptEnd < videoNow) { this._handyFsFinished = true; return }
    let queued = 0
    while (this._handyFsNextSampleMs <= horizonEnd) {
      let at = this._handyFsNextSampleMs
      const last = at >= scriptEnd
      if (last) at = scriptEnd
      this._handyFsNextSampleMs = at + step
      // Video time → stream time. Dividing by playbackRate keeps the script
      // aligned at non-1x speeds.
      const t = Math.round(streamAt + (at - map.videoMs) / rate)
      // After a small re-map the first new points can land on or before ones
      // already sent; the device needs strictly increasing times.
      if (t > this._handyLastT) {
        this._handyBuffer.push({ t, x: this._handyScriptPos(curve.sample(at + offsetMs)) })
        this._handyLastT = t
        queued++
      }
      if (last) { this._handyFsFinished = true; break }
    }
    if (queued > 0) this._handyFlushBuffer()
  }

  // Logs one feed tick outcome at most once a second per kind.
  _handyFeedLog(kind, data) {
    const now = this._handyNow()
    const seen = this._handyFeedLogAt ||= {}
    if (seen[kind] && now - seen[kind] < 1000) return
    seen[kind] = now
    this._handyLog(kind, data)
  }

  _handyFsFeed() {
    const v = this._videoEl
    if (!v || v.paused || v.ended) {
      this._handyFeedLog('feed:skip', { reason: !v ? 'no video' : v.ended ? 'ended' : 'paused' })
      return
    }
    const clock = this._readVideoClock()
    if (!clock || clock.seconds == null) { this._handyFeedLog('feed:skip', { reason: 'no clock', clock: v.clock || null }); return }
    if (clock.stalled) {
      // Buffering: drop what is queued so the device stops with the picture.
      this._handyFeedLog('feed:stalled', { seconds: clock.seconds, clock: v.clock || null })
      if (!this._handyStalled) { this._handyStalled = true; void this._handyFsResync() }
      return
    }
    // The first reading after a clock reset reports an infinite jump; that is
    // not a seek, so it must not throw away the primed points.
    const jumped = Number.isFinite(clock.jump) && clock.jump > SYNC_JUMP_S
    if (this._handyStalled || jumped) {
      this._handyLog('feed:restart', { stalled: !!this._handyStalled, jump: clock.jump })
      // Back from a stall, or a jump nobody announced (loop wrap): everything
      // queued is on the wrong timeline, so restart from the live position.
      if (!this._handyStalled) void this._handyFsResync()
      this._handyStalled = false
      this._handyFsMap = null
      this._handyFsNextSampleMs = null
      this._handyFsFinished = false
    }
    if (this._handyFsFinished) return

    // Keep one steady video → device mapping. Rebuilding it from the player's
    // coarse clock on every tick made point spacing wobble (choppy strokes).
    // Re-map softly on small drift; restart the stream on large drift.
    const now = this._handyNow()
    const clockMs = clock.seconds * 1000
    const rate = clock.rate || 1
    let map = this._handyFsMap
    if (map) {
      const predicted = map.videoMs + (now - map.wall) * map.rate
      const drift = Math.abs(predicted - clockMs)
      if (drift > 120 || map.rate !== rate) this._handyLog('feed:remap', { drift: Math.round(drift), rate, mapRate: map.rate })
      if (map.rate !== rate || drift > 600) {
        void this._handyFsResync()
        this._handyFsNextSampleMs = null
        map = null
      } else if (drift > 120) {
        map = null
      }
    }
    if (!map) map = this._handyFsMap = { wall: now, videoMs: clockMs, rate }
    const videoNow = map.videoMs + (now - map.wall) * map.rate
    this._handyFeedLog('feed:tick', { videoMs: Math.round(videoNow), clockMs: Math.round(clockMs), rawTime: v.currentTime,
      streamNow: this._handyStreamNow(), lastT: this._handyLastT, finished: this._handyFsFinished })
    this._handyFsFill(videoNow, map)
  }

  async _handyFlushBuffer() {
    if (this._handyBuffer.length === 0 || this._handyFlushInFlight) return
    this._handyFlushInFlight = true
    // hsp/add takes at most 100 points, and never more than the device holds.
    const limit = Math.max(1, Math.min(100, this._handyMaxPoints || 100))
    const points = this._handyBuffer.slice(0, limit)
    this._handyBuffer = this._handyBuffer.slice(limit)
    const isFirstBatch = !this._handyPlaying
    const gen = this._handyGen

    try {
      const data = await this._handyRequest('PUT', 'hsp/add', () => {
        this._handyTailIndex += points.length
        return { points, flush: isFirstBatch, tail_point_stream_index: this._handyTailIndex }
      }, { gen })
      if (data?.skipped) return

      if (isFirstBatch) {
        const played = await this._handyRequest('PUT', 'hsp/play', () => {
          const now = this._handyNow()
          return {
            start_time:    Math.round(now - this._handyStreamStartAt),
            server_time:   Math.round(now + this._handyServerOffset),
            playback_rate: 1.0,
            loop: false,
          }
        }, { gen })
        if (played?.skipped) return
        // A resync while this play was in flight already flushed the device;
        // marking the stream as playing then would mean no new play is sent
        // and the device stays stopped.
        if (gen !== this._handyGen) return
        this._handyPlaying = true
      }

      // A full buffer is normal: the API drops the oldest (already played)
      // points to make room for new ones. The buffer is small (~100 points),
      // so flushing whenever it looked full restarted the stream after every
      // batch and the device stopped after a stroke or two. Only remember the
      // size, so the script feed can space its points to fit.
      const max = Number(data.result?.max_points)
      if (max > 0) this._handyMaxPoints = max

      if (store().errorMsg) useDeviceStore.setState({ errorMsg: null })
    } catch (err) {
      const msg = `Handy stroke failed: ${err.message}`
      console.error(msg, err)
      // A lost batch leaves a hole in the device's stream; start a fresh one
      // rather than let later points pile up behind the gap.
      if (gen === this._handyGen && this._handyFsTimer) {
        void this._handyFsResync()
        this._handyFsNextSampleMs = null
      }
      // Surface the error without tearing down the connection (status stays 'connected')
      if (store().errorMsg !== msg) useDeviceStore.setState({ errorMsg: msg })
    } finally {
      this._handyFlushInFlight = false
      if (this._handyBuffer.length > 0) this._handyFlushBuffer()
    }
  }

  // ── Direct serial — FUNSR1 2.0 (T-code, Web Serial API) ────────────────────

  async connectSerial({ reusePermission = false } = {}) {
    if (hasNativeSerialBridge()) return this._connectNativeSerial(reusePermission)
    if (!navigator.serial) {
      useDeviceStore.setState({
        status: 'error',
        errorMsg: 'Web Serial API is not available. Use Chrome or Edge.',
        provider: null,
      })
      return
    }
    const { provider } = store()
    // Mutual exclusion
    if (provider === 'intiface') await this.disconnect()
    if (provider === 'handy')    await this.disconnectHandy()

    useDeviceStore.setState({ status: 'connecting', errorMsg: null, provider: 'serial' })
    try {
      let port
      if (reusePermission) {
        const ports = await navigator.serial.getPorts()
        const last = readLastSerialPort()
        port = ports.find(candidate => {
          const info = candidate.getInfo()
          return last && info.usbVendorId === last.usbVendorId && info.usbProductId === last.usbProductId
        }) || ports[0]
        if (!port) throw new Error('No previously authorized serial device found')
      } else {
        port = await navigator.serial.requestPort()
      }
      await port.open({ baudRate: 115200 })
      this._serialPort   = port
      this._serialWriter = port.writable.getWriter()
      const info    = port.getInfo()
      const portStr = info.usbVendorId ? `USB VID ${info.usbVendorId.toString(16).toUpperCase()}` : 'Serial'
      rememberLastSerialPort(info)
      useDeviceStore.setState({
        status:         'connected',
        serialPortInfo: portStr,
        devices: [{ name: 'FUNSR1 2.0 (Serial)', index: 0, canLinear: true, canVibrate: false, canMultiAxis: true, outputTypes: ['T-Code L0/L1/L2/R0/R1/R2'] }],
      })
      rememberLastDeviceProvider('serial')
      this.startEdgeMode()   // no-op unless Edge Mode was left armed
    } catch (err) {
      useDeviceStore.setState({
        status:   'error',
        errorMsg: err.name === 'NotFoundError' ? 'No port selected' : err.message || 'Could not open serial port',
        provider: null,
      })
    }
  }

  async disconnectSerial() {
    this._stopAll()
    this._serialSettingsUnsubscribe?.()
    this._serialSettingsUnsubscribe = null
    if (this._nativeSerial) {
      await this._nativeSerial.disconnect().catch(error => console.warn('Serial disconnect failed', error))
      this._nativeSerial = null
    }
    this._serialPending.clear()
    if (this._serialWriter) {
      try { await this._serialWriter.releaseLock() } catch (_) {}
      this._serialWriter = null
    }
    if (this._serialPort) {
      try { await this._serialPort.close() } catch (_) {}
      this._serialPort = null
    }
    useDeviceStore.setState({
      status: 'disconnected', devices: [], mode: 'off',
      provider: null, serialPortInfo: null,
    })
  }

  _sendLinearSerial(posPercent, durationMs) {
    // The stroke axis (L0) is what patterns/cum/test drive. Delegate to the
    // generic per-axis sender so all T-Code formatting lives in one place.
    this._sendAxisSerial('L0', posPercent, durationMs)
  }

  // ── Multi-axis output ───────────────────────────────────────────────────────
  // axisId is a T-Code channel: L0 stroke, L1 surge, L2 sway, R0 twist,
  // R1 roll, R2 pitch. Only the serial (T-Code) provider has physical multi-axis
  // hardware — Handy and Intiface devices are single-axis, so non-L0 axes are
  // simply dropped for them rather than faked.
  _sendAxis(axisId, posPercent, durationMs) {
    const { provider } = store()
    if (provider === 'serial') { this._sendAxisSerial(axisId, posPercent, durationMs); return }
    // Handy / Intiface: only the stroke axis maps to real hardware
    if (axisId === 'L0') this._sendLinear(posPercent, durationMs)
  }

  _sendAxisSerial(axisId, posPercent, durationMs) {
    if (!this._serialWriter && !this._nativeSerial) return
    if (!['L0', 'L1', 'L2', 'R0', 'R1', 'R2'].includes(axisId)) return
    let p = clamp(posPercent, 0, 100)
    this._fsShaper.record(axisId, p)
    // The stroke limiter is a stroke-window constraint — it must apply ONLY to
    // L0. Clamping rotation/secondary axes to the stroke floor/ceiling would
    // distort the authored choreography, so those pass through unmodified.
    if (axisId === 'L0') {
      const { strokeFloor, strokeCeiling } = store()
      p = strokeFloor + (strokeCeiling - strokeFloor) * (p / 100)
    }
    const pos = Math.round(clamp(p / 100, 0, 1) * 9999)
    const dur = Math.max(1, Math.round(durationMs))
    if (this._nativeSerial) { this._nativeSerial.move(axisId, clamp(p, 0, 100), dur); return }
    const cmd = `${axisId}${String(pos).padStart(4, '0')}I${dur}\n`
    // Browser fallback: one bounded writer, latest sample per axis, grouped
    // per microtask. Desktop script playback uses the native thread instead.
    this._serialPending.set(axisId, cmd.trim())
    if (!this._serialWriteBusy) {
      this._serialWriteBusy = true
      queueMicrotask(() => this._drainSerialWrites())
    }
  }

  async _drainSerialWrites() {
    const writer = this._serialWriter
    try {
      while (writer && writer === this._serialWriter && this._serialPending.size) {
        const commands = [...this._serialPending.values()].join(' ') + '\n'
        this._serialPending.clear()
        await writer.write(textEncoder.encode(commands))
      }
    } catch (error) {
      this._serialOutputFailed(error)
    } finally {
      this._serialWriteBusy = false
    }
  }

  _nativeSerialParams() {
    const s = store()
    return { strokeFloor: s.strokeFloor, strokeCeiling: s.strokeCeiling,
      axisEnabled: s.funscriptAxes || {},
      // Per-video offset plus the serial device's own latency compensation.
      offsetMs: (s.funscriptOffsetMs || 0) + (s.motion?.latencyMs?.serial || 0),
      gate: this._edgeGate, axisSettings: s.motion?.axisSettings || {}, motion: s.motion }
  }

  _serialOutputFailed(error) {
    const message = error?.message || String(error)
    if (store().status === 'error' && store().errorMsg === message) return
    this._stopAll()
    this._serialPending.clear()
    useDeviceStore.setState({ status: 'error', mode: 'off', errorMsg: message })
    useFunscriptPlayerStore.setState({ playing: false, status: 'error', error: message })
  }

  async _connectNativeSerial(reusePermission) {
    const { provider } = store()
    if (provider === 'intiface') await this.disconnect()
    if (provider === 'handy') await this.disconnectHandy()
    if (provider === 'serial') await this.disconnectSerial()
    useDeviceStore.setState({ status: 'connecting', errorMsg: null, provider: 'serial' })
    let native = null
    try {
      const ports = await window.pywebview.api.serial_ports()
      if (!ports.length) throw new Error('No serial ports found. Connect your device via USB.')
      const last = readLastSerialPort()
      let port
      if (reusePermission) {
        port = ports.find(p => p.device === last?.device &&
          (last.serialNumber ? p.serialNumber === last.serialNumber :
            p.usbVendorId === last.usbVendorId && p.usbProductId === last.usbProductId))
        // Never choose an arbitrary COM port during quick reconnect.
        if (!port) throw new Error('The previously connected serial port was not found')
      } else port = await chooseNativeSerialPort(ports)
      native = new NativeSerial(status => {
        if (this._nativeSerial !== native || this._funscriptOwner !== 'independent' || !this._nativeSerialPlaying) return
        const state = this._independentFs
        if (!state) return
        state.startTime = status.time
        state.startedAt = nowMs()
        state.onTime?.(status.time, state.duration)
        if (status.ended) {
          this._nativeSerialPlaying = false
          state.paused = true
          state.onEnd?.()
        }
      }, error => { if (this._nativeSerial === native) this._serialOutputFailed(error) })
      this._nativeSerial = native
      await native.connect(port)
      rememberLastSerialPort(port)
      rememberLastDeviceProvider('serial')
      useDeviceStore.setState({ status: 'connected', serialPortInfo: `${port.device} · ${port.description}`,
        devices: [{ name: port.description || 'T-Code Serial', index: 0, canLinear: true,
          canVibrate: false, canMultiAxis: true, outputTypes: ['T-Code L0/L1/L2/R0/R1/R2'] }] })
      this._serialSettingsUnsubscribe = useDeviceStore.subscribe((state, previous) => {
        if (this._nativeSerialPlaying && (state.strokeFloor !== previous.strokeFloor ||
          state.strokeCeiling !== previous.strokeCeiling || state.funscriptAxes !== previous.funscriptAxes ||
          state.funscriptOffsetMs !== previous.funscriptOffsetMs || state.motion !== previous.motion)) {
          const params = this._nativeSerialParams()
          if (this._funscriptOwner === 'independent') { delete params.axisEnabled; delete params.offsetMs }
          native.update(params)
        }
      })
      this.startEdgeMode()
    } catch (error) {
      await native?.disconnect().catch(() => {})
      if (this._nativeSerial === native) this._nativeSerial = null
      useDeviceStore.setState({ status: 'error', errorMsg: error.message || String(error), provider: null })
    }
  }
}

export const deviceService = new DeviceService()
// The persistent player store calls into this singleton without importing it
// eagerly, avoiding a service/store cycle while keeping a stable public action.
useFunscriptPlayerStore.getState().attachService(deviceService)
