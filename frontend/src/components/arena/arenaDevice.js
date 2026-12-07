// Arena device output (rules §2, §6.6, §11.3).
//
// One stroke loop for the whole Arena. The board sets a target (speed 0–1,
// zone, rhythm) and this turns it into strokes through deviceService, which
// owns the providers and the global stroke limiter. Without a connected device
// the loop still runs, so the board's device panel shows what it would do.
import { deviceService } from '../../services/device'
import { ARENA_RHYTHMS, ARENA_ZONES, useDeviceStore } from '../../store/deviceStore'

// Stroke window per zone, in % of the calibrated range (100 = tip end).
export const ZONE_RANGE = {
  tip: [70, 100], upper: [45, 90], middle: [25, 75], base: [0, 45], full: [0, 100],
}
const SPICE_BAND = {                       // speed band per spice (tune)
  safe: [0.15, 0.35], suggestive: [0.3, 0.55], explicit: [0.5, 0.8], hardcore: [0.7, 1],
}
const RARITY_STEP = { C: 0, R: 0.25, SR: 0.5, UR: 0.75, SPR: 1 }
const SPICE_ZONES = {
  safe: ['tip', 'upper'], suggestive: ['upper', 'middle'],
  explicit: ['middle', 'full'], hardcore: ['full', 'base'],
}
const ROLE_RHYTHMS = {
  scene: ['steady', 'waves'], gallery: ['bursts', 'steady'], cosplay: ['waves', 'slow_tease'],
  collab: ['bursts', 'waves'], hof: ['waves', 'steady'],
}
const IDLE_ZONES = ['middle', 'upper', 'full', 'tip', 'base']
const PUBLISH_MS = 250

function hash(value) {
  let h = 2166136261
  for (const ch of String(value)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
}

export function enabledZones(setup) {
  const list = ARENA_ZONES.filter(z => setup?.zones?.[z])
  return list.length ? list : ['full']
}

export function enabledRhythms(setup) {
  const list = ARENA_RHYTHMS.filter(r => setup?.rhythms?.[r])
  return list.length ? list : ['steady']
}

// Preferred options that are switched on, else anything switched on.
export function pickEnabled(preferred, enabled, seed) {
  const usable = preferred.filter(p => enabled.includes(p))
  const pool = usable.length ? usable : enabled
  return pool[seed % pool.length]
}

// Every card has one fixed pattern: spice sets the speed band, rarity where it
// sits in that band, zone and rhythm come only from the enabled lists.
export function cardPattern(card, setup) {
  if (!card) return null
  const spice = String(card.spice || 'suggestive').toLowerCase()
  const band = SPICE_BAND[spice] || SPICE_BAND.suggestive
  const step = RARITY_STEP[card.rarity] ?? 0.5
  const seed = hash(card.card_id ?? card.uid)
  return {
    speed: band[0] + (band[1] - band[0]) * step,
    zone: pickEnabled(SPICE_ZONES[spice] || SPICE_ZONES.suggestive, enabledZones(setup), seed),
    rhythm: pickEnabled(ROLE_RHYTHMS[card.role] || ['steady'], enabledRhythms(setup), seed >>> 3),
  }
}

export function idlePattern(speed, setup, preferRhythm = 'waves') {
  return {
    speed,
    zone: pickEnabled(IDLE_ZONES, enabledZones(setup), 0),
    rhythm: pickEnabled([preferRhythm, 'steady'], enabledRhythms(setup), 0),
  }
}

// Speed and stroke-length multipliers for a rhythm, t seconds into the pattern.
function rhythmShape(rhythm, t) {
  if (rhythm === 'waves') return { speed: 0.55 + 0.45 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 10)), length: 1 }
  if (rhythm === 'bursts') return (t % 4) < 2.5 ? { speed: 1, length: 1 } : { speed: 0.35, length: 0.6 }
  if (rhythm === 'slow_tease') return { speed: 0.45, length: 0.6, linger: 1.6 }
  return { speed: 1, length: 1 }
}

class ArenaDevice {
  constructor() {
    this.running = false
    this.target = null
    this.targetAt = 0
    this.ceiling = 1
    this.holdUntil = 0
    this.slowUntil = 0
    this.slowFactor = 1
    this.direction = 1
    this.timer = null
    this.stroke = null      // the move in flight: { from, to, at, ms }, to cut into it on a pattern change
    this.lastPublish = 0
    this.lastRuntime = ''
    this.owned = false      // the Arena holds the device right now
    this.yielded = false    // the player stopped it or something else took it: hands off
  }

  start(ceiling = 1) {
    this.ceiling = ceiling
    if (this.running) return
    this.running = true
    this.direction = 1
    this.owned = false
    this.yielded = false
    this._claim()
    this._tick()
  }

  stop() {
    this.running = false
    clearTimeout(this.timer)
    this.timer = null
    this.stroke = null
    this.target = null
    this.holdUntil = 0
    this.slowUntil = 0
    if (this.owned) deviceService.releaseArenaControl()
    this.owned = false
    this.lastRuntime = ''
    useDeviceStore.setState({ arenaRuntime: null })
  }

  // target: { speed 0–1, zone, rhythm, label } or null for no output.
  set(target) {
    const same = this.target && target && this.target.zone === target.zone
      && this.target.rhythm === target.rhythm && Math.abs(this.target.speed - target.speed) < 0.001
    if (same) { this.target.label = target.label; return }
    if (!this.target || !target || this.target.rhythm !== target?.rhythm) this.targetAt = Date.now()
    const changed = !this.target || !target || this.target.zone !== target.zone || this.target.rhythm !== target.rhythm
      || Math.abs(this.target.speed - target.speed) >= 0.08
    this.target = target ? { ...target } : null
    if (changed) this._retarget()
  }

  // Device stops dead for ms (a block, a ruin).
  hold(ms) {
    this.holdUntil = Math.max(this.holdUntil, Date.now() + ms)
    this._retarget()
  }

  // Device slows to factor × speed for ms (pull back, edging your own card).
  slow(ms, factor) {
    this.slowUntil = Date.now() + ms
    this.slowFactor = factor
    this._retarget()
  }

  // A new pattern starts now, not after the stroke in flight: at low speeds one
  // half-stroke is 1–3 s, longer than an attack's animation. Finish the current
  // direction at the new speed and zone from where the device is right now.
  _retarget() {
    if (!this.running || !this.timer) return
    clearTimeout(this.timer)
    this.timer = null
    const st = this.stroke
    const state = this.live()
    const done = st ? Math.min(1, (Date.now() - st.at) / Math.max(1, st.ms)) : 1
    const here = st ? st.from + (st.to - st.from) * done : null
    if (!st || !state || state.held || state.spm <= 0) {
      if (st && done < 1) deviceService.arenaStroke(here, 80)     // stop where it is, not at the end of the stroke
      this.stroke = null
      this._tick()
      return
    }
    if (done >= 1) { this._tick(); return }
    this.direction *= -1                    // back to the direction that move was going
    const goal = this.direction === 1 ? state.strokeMax : state.strokeMin
    let half = Math.round(60000 / state.spm / 2)
    if (this.direction === -1) half = Math.round(half * state.linger)
    const full = Math.max(1, Math.abs(state.strokeMax - state.strokeMin))
    const ms = Math.max(60, Math.round(half * Math.min(1, Math.abs(goal - here) / full)))
    this._move(here, goal, ms)
  }

  _move(from, to, ms) {
    deviceService.arenaStroke(to, ms)
    this.stroke = { from, to, at: Date.now(), ms }
    this.direction *= -1
    this.timer = setTimeout(() => this._tick(), ms)
  }

  held() { return Date.now() < this.holdUntil }

  // Take an idle device. Never steal it from freestyle or a synced video, and
  // never take it back after the player stopped it (the Stop device hotkey) or
  // another player took it. A disconnect and reconnect is fair game again.
  _claim() {
    const s = useDeviceStore.getState()
    if (s.status !== 'connected') { this.owned = false; this.yielded = false; return }
    if (s.mode === 'arena') { this.owned = true; return }
    if (this.owned) { this.yielded = true; this.owned = false }
    if (s.mode === 'off' && !this.yielded) this.owned = deviceService.takeArenaControl()
  }

  // The Arena handed the device to something on purpose (the reward finish's
  // funscript) and wants it back.
  reclaim() {
    this.yielded = false
    this.owned = false
    if (this.running) this._claim()
  }

  live() {
    const now = Date.now()
    const setup = useDeviceStore.getState().arenaDevice
    const target = this.target
    if (!target) return null
    const shape = rhythmShape(target.rhythm, (now - this.targetAt) / 1000)
    const slow = now < this.slowUntil ? this.slowFactor : 1
    const speed = Math.max(0, Math.min(1, target.speed)) * shape.speed * slow
    const top = Math.max(setup.minSpm, setup.maxSpm * this.ceiling)
    const spm = Math.round(setup.minSpm + (top - setup.minSpm) * speed)
    const [lo, hi] = ZONE_RANGE[target.zone] || ZONE_RANGE.full
    const span = (hi - lo) * shape.length
    const zoneMin = target.rhythm === 'slow_tease' ? hi - span : lo + ((hi - lo) - span) / 2
    const range = setup.strokeTop - setup.strokeBottom
    return {
      spm,
      speed,
      zone: target.zone,
      rhythm: target.rhythm,
      label: target.label || null,
      held: now < this.holdUntil,
      zoneMin: Math.round(zoneMin),
      zoneMax: Math.round(zoneMin + span),
      strokeMin: setup.strokeBottom + (range * zoneMin) / 100,
      strokeMax: setup.strokeBottom + (range * (zoneMin + span)) / 100,
      linger: shape.linger || 1,
    }
  }

  _publish(state) {
    const now = Date.now()
    const runtime = state && {
      spm: state.spm, speed: Math.round(state.speed * 100) / 100, zone: state.zone, rhythm: state.rhythm,
      zoneMin: state.zoneMin, zoneMax: state.zoneMax, held: state.held, label: state.label,
      yielded: this.yielded,
    }
    const key = JSON.stringify(runtime)
    if (key === this.lastRuntime || (now - this.lastPublish < PUBLISH_MS && runtime && !runtime.held)) return
    this.lastRuntime = key
    this.lastPublish = now
    useDeviceStore.setState({ arenaRuntime: runtime })
  }

  _tick() {
    if (!this.running) return
    this._claim()
    const state = this.live()
    this._publish(state)
    if (!state || state.held || state.spm <= 0) {
      this.stroke = null
      this.timer = setTimeout(() => this._tick(), 150)
      return
    }
    let half = Math.round(60000 / state.spm / 2)
    if (this.direction === -1) half = Math.round(half * state.linger)
    const pos = this.direction === 1 ? state.strokeMax : state.strokeMin
    const from = this.stroke ? this.stroke.to : (this.direction === 1 ? state.strokeMin : state.strokeMax)
    this._move(from, pos, half)
  }
}

export const arenaDevice = new ArenaDevice()
