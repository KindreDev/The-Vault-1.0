import { useCallback, useEffect, useRef, useState } from 'react'
import { useDeviceStore } from '../../store/deviceStore'
import { arenaDevice, cardPattern, enabledRhythms, enabledZones, idlePattern, pickEnabled } from './arenaDevice'

// Live match (rules §6.6, §6.7, §6.10). All (tune).
const PRESSURE_BASE = 0.1          // device base at full Stamina
const PRESSURE_CAP = 0.7           // weakness pressure + turn clock never go past this
const CLOCK_GRACE_MS = 5000        // thinking time before the clock creeps
const CLOCK_STEP_MS = 3000
const CLOCK_STEP = 0.05
const STALL_LINE_MS = 12000        // she comments on stalling once per turn
const SUDDEN_STEP = 0.05           // per sudden-death round, on top of the cap
const OWN_CARD_SPEED = 0.85        // the player's own attacks run a little softer
const BLOCK_HOLD_MS = 5000
const PULL_BACK = [10000, 0.3]
const OWN_EDGE = [6000, 0.5]
const HOLDING = [4000, 0.3]        // edging in your own climax window
const CALM_SPEED = 0.1             // a Calm card playing on the stage
const COVERED_SPEED = 0.35         // her attack lands on the girl who Covered it
const HER_WINDOW_SPEED = 1         // her climax window: full speed (rules §6.9)
const YOUR_WINDOW_SPEED = 0.9
const BEG_TEASE_MS = 5000          // "tease" beg: slow 5 s, then harder
const BEG_TEASE_SLOW = 0.3
const BEG_TEASE_HARD = 1.3
const BEG_MERCY_SPEED = 0.45
// Her mood changes how hard she milks between attacks (rules §6.8).
const MOOD_PRESSURE = { neutral: 1, soft: 0.8, horny: 1.15, angry: 1.3 }
const MILK_SPEED = 1
const CLASH_SPEED = 0.22          // the Crown Clash reward: slow and gentle
const SCRIPTED_FALLBACK = 0.8      // a Scripted Dare without a connected script

// After the match (rules §6.11, §6.13). All (tune).
const MILKING_LOCK_MS = 30000
const DEMOTION_LOCK_MS = 60000     // demoted in Ranked: a long milking round (rules §6.11)
const MILKING_SPEED = 0.3
const MILKING_AFTER_SPEED = 0.22
const RUIN_RAMP_MS = 25000
const RUIN_FROM = 0.55
const RUIN_STOP_MS = 10000
const RUIN_CRUEL = new Set(['dominant', 'cold', 'yandere', 'tsundere', 'teasing', 'bold', 'kuudere'])
const TEASE_MS = 60000
const TEASE_SPEED = 0.35
const SURRENDER_MS = 20000
const SURRENDER_SPEED = 0.5
const FINISH_SPEED = 0.75
const MOMENT_DELAY_MS = 4000       // let her result line breathe before the next one

function aftermathKind(result) {
  if (!result) return null
  if (result.winner === 'player') return 'finish'
  if (result.reason === 'cum') return 'milking'
  if (result.reason === 'stamina' || result.reason === 'sudden_death') return 'ruin'
  if (result.reason === 'deck_out') return 'tease'
  return 'surrender'
}

// A chosen or locked pattern (Calm, Shift, Dare) on top of a base pattern.
// Zones and rhythms the player switched off are never used.
function withPattern(base, chosen, setup) {
  if (!chosen) return base
  return {
    ...base,
    speed: chosen.speed ?? base.speed,
    zone: chosen.zone ? pickEnabled([chosen.zone], enabledZones(setup), 0) : base.zone,
    rhythm: chosen.rhythm ? pickEnabled([chosen.rhythm], enabledRhythms(setup), 0) : base.rhythm,
  }
}

function begShape(target, pending, begMs) {
  if (pending.beg === 'finish') return { ...target, speed: 1, zone: 'tip', label: 'She goes for the tip' }
  if (pending.beg === 'mercy') return { ...target, speed: Math.min(target.speed, BEG_MERCY_SPEED), label: 'She shows mercy' }
  if (pending.beg === 'tease') {
    return begMs < BEG_TEASE_MS
      ? { ...target, speed: target.speed * BEG_TEASE_SLOW, label: 'She slows down…' }
      : { ...target, speed: Math.min(1, target.speed * BEG_TEASE_HARD), label: '…then harder' }
  }
  return target
}

function liveTarget(state, pendingCard, setup, clockMs, begMs) {
  const pending = state.pending
  if (pending?.kind === 'clash') {
    const base = pendingCard ? cardPattern(pendingCard, setup) : idlePattern(CLASH_SPEED, setup)
    return {
      ...base, speed: CLASH_SPEED,
      zone: pending.pattern?.zone ? pickEnabled([pending.pattern.zone], enabledZones(setup), 0) : base.zone,
      rhythm: pickEnabled(['waves', 'steady'], enabledRhythms(setup), 0),
      label: 'Crown Clash reward',
    }
  }
  if (pending?.kind === 'dare' && pending.action === 'scripted') {
    const base = pendingCard ? cardPattern(pendingCard, setup) : idlePattern(SCRIPTED_FALLBACK, setup)
    return { ...base, speed: SCRIPTED_FALLBACK, label: 'Scripted Dare' }
  }
  if (pending?.kind === 'milk') {
    const target = {
      speed: MILK_SPEED,
      zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0),
      rhythm: pickEnabled(['steady'], enabledRhythms(setup), 0),
      label: 'She milks you',
    }
    return begShape(pending.cut === 'block' ? { ...target, speed: target.speed * 0.5 } : target, pending, begMs)
  }
  if (pending?.kind === 'window') {
    const hers = pending.by === 'her'
    const target = {
      speed: hers ? HER_WINDOW_SPEED : YOUR_WINDOW_SPEED,
      zone: pickEnabled(['full', 'middle', 'upper'], enabledZones(setup), 0),
      rhythm: pickEnabled(['steady'], enabledRhythms(setup), 0),
      label: hers ? 'Her climax window' : 'Your climax window',
    }
    return hers ? begShape(target, pending, begMs) : target
  }
  if (pending && pendingCard && !(pending.stage === 'choose' || pending.stage === 'cover')) {
    const pattern = cardPattern(pendingCard, setup)
    if (pending.kind === 'dare') return { ...withPattern(pattern, pending.pattern, setup), label: 'Dare' }
    if (pending.kind === 'action') {
      const shaped = withPattern(pattern, pending.pattern, setup)
      return pending.action === 'calm'
        ? { ...shaped, speed: CALM_SPEED, label: 'Calm' }
        : { ...shaped, speed: shaped.speed * OWN_CARD_SPEED, label: 'Shift' }
    }
    const mine = pending.by === 'player'
    if (mine && pending.flags?.full_send) return { ...pattern, speed: OWN_CARD_SPEED, zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0), label: 'Full send' }
    if (mine) return { ...pattern, speed: pattern.speed * OWN_CARD_SPEED, label: 'Your attack' }
    // One of your girls Covered it: the hit lands on her, you only feel a little.
    if (pending.cover_uid) return { ...pattern, speed: pattern.speed * COVERED_SPEED, label: 'Covered' }
    const override = pending.flags?.override
    let target = { ...withPattern(pattern, override?.pattern, setup), label: override ? `Her attack (${override.action})` : 'Her attack' }
    // Effect library (rules §4.6): Full send goes all the way; a Tip-teased girl only works the tip, slower.
    if (pending.flags?.full_send) target = { ...target, speed: 1, zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0), label: 'Full send' }
    if (pending.flags?.tip_tease) target = { ...target, speed: target.speed * 0.5, zone: pickEnabled(['tip', 'upper'], enabledZones(setup), 0), label: 'Tip tease' }
    return begShape(target, pending, begMs)
  }
  const you = state.player
  const weakness = PRESSURE_BASE + (PRESSURE_CAP - PRESSURE_BASE) * (1 - Math.max(0, you.hp) / you.max)
  const clock = clockMs > CLOCK_GRACE_MS ? (Math.floor((clockMs - CLOCK_GRACE_MS) / CLOCK_STEP_MS) + 1) * CLOCK_STEP : 0
  const sudden = state.round >= 13 ? SUDDEN_STEP * (state.round - 12) : 0
  const mood = MOOD_PRESSURE[state.her.mood] || 1
  const speed = Math.min(1, Math.min(PRESSURE_CAP, weakness + clock) * mood + sudden)
  return { ...idlePattern(speed, setup), label: clock > 0 ? 'Turn clock' : 'Pressure' }
}

// Drives the device for one match: card patterns, pressure, the turn clock,
// edge reactions, then the punishment or the reward finish.
export function useArenaDevice({ state, pendingCard, moment, rewards }) {
  const setup = useDeviceStore(s => s.arenaDevice)
  const connected = useDeviceStore(s => s.status === 'connected')
  const ended = state?.phase === 'ended'
  const demoted = !!rewards?.ranked?.demoted
  const kind = ended ? (demoted ? 'milking' : aftermathKind(state.result)) : null
  const ceiling = state?.device_ceiling ?? 1
  const [now, setNow] = useState(() => Date.now())
  const [after, setAfter] = useState(null)
  const afterRef = useRef(null)
  afterRef.current = after
  const [finishPattern, setFinishPattern] = useState(null)
  const idleSince = useRef(Date.now())
  const begSeen = useRef({ key: null, at: 0 })
  const stalledRound = useRef(null)
  const timers = useRef([])
  const momentRef = useRef(moment)
  momentRef.current = moment

  const later = useCallback((fn, ms) => { timers.current.push(setTimeout(fn, ms)) }, [])

  useEffect(() => {
    arenaDevice.start(ceiling)
    return () => {
      timers.current.forEach(clearTimeout)
      timers.current = []
      arenaDevice.stop()
    }
  }, [ceiling])

  // A 1 s heartbeat for the clock, the ramps and the countdowns.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // ── Live match ──────────────────────────────────────────────────────────────
  // The tutorial never rushes you: you are reading the coach.
  const thinking = state?.phase === 'player' && !state?.pending && !state?.tutorial
  useEffect(() => { idleSince.current = Date.now() }, [thinking, state?.round])

  useEffect(() => {
    if (!state || ended) return
    const clockMs = thinking ? Date.now() - idleSince.current : 0
    const begKey = state.pending?.beg ? `${state.round}:${state.pending.uid || state.pending.kind}` : null
    if (begKey !== begSeen.current.key) begSeen.current = { key: begKey, at: Date.now() }
    arenaDevice.set(liveTarget(state, pendingCard, setup, clockMs, Date.now() - begSeen.current.at))
    if (thinking && clockMs >= STALL_LINE_MS && stalledRound.current !== state.round) {
      stalledRound.current = state.round
      momentRef.current?.('stalling')
    }
  }, [state, pendingCard, setup, ended, thinking, now])

  // ── Aftermath ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!kind) return
    const start = Date.now()
    const screenOnly = useDeviceStore.getState().status !== 'connected'
    const cruel = RUIN_CRUEL.has(String(state.opponent?.personality || '').toLowerCase())
    const base = { kind, start, unlocked: screenOnly || kind === 'finish', ruinDone: 0, ruinTotal: cruel ? 3 : 2, ruinStart: start, ruinedUntil: 0 }
    setAfter(base)
    if (kind === 'finish') {
      setFinishPattern({ ...idlePattern(FINISH_SPEED, setup, 'steady'), zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0) })
      return
    }
    const startLine = { milking: 'milking_start', ruin: 'ruin_start', tease: 'tease_start', surrender: 'surrender_milking' }[kind]
    later(() => momentRef.current?.(startLine), MOMENT_DELAY_MS)
    const lockMs = { milking: demoted ? DEMOTION_LOCK_MS : MILKING_LOCK_MS, tease: TEASE_MS, surrender: SURRENDER_MS }[kind]
    if (lockMs) {
      later(() => {
        setAfter(a => a && { ...a, unlocked: true, ended: kind !== 'milking' })
        momentRef.current?.({ milking: 'leave_unlocked', tease: 'tease_done', surrender: 'surrender_done' }[kind])
      }, lockMs)
    }
    // The setup is read once when the punishment starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  useEffect(() => {
    if (!after) return
    const t = Date.now()
    if (after.kind === 'finish') {
      arenaDevice.set(finishPattern && { ...finishPattern, label: 'Reward finish' })
    } else if (after.kind === 'milking') {
      arenaDevice.set({ ...idlePattern(after.unlocked ? MILKING_AFTER_SPEED : MILKING_SPEED, setup), label: 'Post-cum milking' })
    } else if (after.kind === 'ruin') {
      if (after.ended) { arenaDevice.set(null); return }
      const ramp = Math.max(0, Math.min(1, (t - after.ruinStart) / RUIN_RAMP_MS))
      arenaDevice.set({
        speed: RUIN_FROM + (1 - RUIN_FROM) * ramp,
        zone: pickEnabled(['tip', 'upper'], enabledZones(setup), 0),
        rhythm: pickEnabled(['steady'], enabledRhythms(setup), 0),
        label: 'Ruin',
      })
    } else if (after.kind === 'tease') {
      if (after.ended) { arenaDevice.set(null); return }
      arenaDevice.set({
        speed: TEASE_SPEED,
        zone: pickEnabled(['tip', 'upper'], enabledZones(setup), 0),
        rhythm: pickEnabled(['slow_tease', 'waves'], enabledRhythms(setup), 0),
        label: 'Tip tease',
      })
    } else if (after.kind === 'surrender') {
      arenaDevice.set(after.ended ? null : { ...idlePattern(SURRENDER_SPEED, setup), label: 'Surrender milking' })
    }
  }, [after, finishPattern, setup, now])

  // Device reactions run the moment a key is pressed, before the server
  // answers: logging a press can take seconds, and a block or a ruin has to
  // stop the device dead right away. The server reaches the same verdict.
  const stateRef = useRef(state)
  stateRef.current = state
  const onPress = useCallback((type) => {
    const s = stateRef.current
    if (!s) return
    if (s.phase !== 'ended') {
      if (type !== 'edge') return
      const pending = s.pending
      if (pending?.kind === 'milk') {
        if (!pending.cut && s.player.blocks > 0) arenaDevice.hold(BLOCK_HOLD_MS)
      } else if (pending?.kind === 'window') {
        if (pending.by === 'player') arenaDevice.slow(...HOLDING)
        else if (s.player.blocks > 0) arenaDevice.hold(BLOCK_HOLD_MS)
      } else if (pending?.kind === 'dare') {
        // The Dare fails; the device drops back when the server answers.
      } else if (pending?.by === 'her') {
        if (pending.cut_from == null && s.player.blocks > 0) arenaDevice.hold(BLOCK_HOLD_MS)
      } else if (pending?.by === 'player') {
        arenaDevice.slow(...OWN_EDGE)
      } else if (s.phase === 'player') {
        arenaDevice.slow(...PULL_BACK)
      }
      return
    }
    const a = afterRef.current
    if (type !== 'cum' || !a || a.kind !== 'ruin' || a.ended || Date.now() < a.ruinedUntil) return
    arenaDevice.hold(RUIN_STOP_MS)
    const ruinDone = a.ruinDone + 1
    const last = ruinDone >= a.ruinTotal
    const next = { ...a, ruinDone, ruinedUntil: Date.now() + RUIN_STOP_MS, ruinStart: Infinity }
    afterRef.current = next
    setAfter(next)
    later(() => {
      if (last) {
        setAfter(b => b && { ...b, ended: true, unlocked: true })
        momentRef.current?.('ruin_done')
      } else {
        setAfter(b => b && { ...b, ruinStart: Date.now() })
        momentRef.current?.('ruin_again')
      }
    }, RUIN_STOP_MS)
  }, [later])

  const lockMs = after && !after.unlocked
    ? ({ milking: demoted ? DEMOTION_LOCK_MS : MILKING_LOCK_MS, tease: TEASE_MS, surrender: SURRENDER_MS }[after.kind] ?? null)
    : null
  return {
    connected,
    after,
    afterPhase: after?.kind ?? null,
    onPress,
    finishPattern,
    setFinishPattern,
    ruined: !!after && now < after.ruinedUntil,
    leaveIn: lockMs ? Math.max(0, Math.ceil((after.start + lockMs - now) / 1000)) : null,
  }
}
