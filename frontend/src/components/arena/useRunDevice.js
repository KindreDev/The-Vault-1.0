import { useCallback, useEffect, useRef, useState } from 'react'
import { useDeviceStore } from '../../store/deviceStore'
import { arenaDevice, cardPattern, enabledRhythms, enabledZones, pickEnabled } from './arenaDevice'

// Edge Run device (rules §7): Heat drives the speed, the run's phase sets zone
// and rhythm, a Shift overrides the phase, Dares and the cum window take over,
// an overload is full speed for 10 s, and every edge slows it right down.
const MIN_SPEED = 0.08
const BANK_SLOW = [6000, 0.25]
const CALM_SPEED = 0.1
const WINDOW_SPEED = 0.9

function phaseTarget(state, setup) {
  const phase = state.run_phase
  const over = phase.override?.pattern || {}
  const speed = MIN_SPEED + (1 - MIN_SPEED) * Math.min(1, state.heat / 100)
  return {
    speed: over.speed ?? speed,
    zone: pickEnabled([over.zone || phase.zone], enabledZones(setup), 0),
    rhythm: pickEnabled([over.rhythm || phase.rhythm], enabledRhythms(setup), 0),
    label: phase.override ? 'Your pattern' : phase.label,
  }
}

function runTarget(state, pendingCard, setup, overloadUntil) {
  if (Date.now() < overloadUntil) {
    return { speed: 1, zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0), rhythm: pickEnabled(['steady'], enabledRhythms(setup), 0), label: 'Overload' }
  }
  const pending = state.pending
  if (pending?.kind === 'window') {
    return { speed: WINDOW_SPEED, zone: pickEnabled(['full', 'middle'], enabledZones(setup), 0), rhythm: pickEnabled(['steady'], enabledRhythms(setup), 0), label: 'Cum window' }
  }
  if (pending?.kind === 'dare' && pending.stage === 'running' && pendingCard) {
    const base = cardPattern(pendingCard, setup)
    const p = pending.pattern || {}
    return {
      speed: p.speed ?? base.speed,
      zone: p.zone ? pickEnabled([p.zone], enabledZones(setup), 0) : base.zone,
      rhythm: p.rhythm ? pickEnabled([p.rhythm], enabledRhythms(setup), 0) : base.rhythm,
      label: 'Dare',
    }
  }
  if (pending?.kind === 'action' && pending.action === 'calm') return { ...phaseTarget(state, setup), speed: CALM_SPEED, label: 'Calm' }
  return phaseTarget(state, setup)
}

export function useRunDevice({ state, pendingCard }) {
  const setup = useDeviceStore(s => s.arenaDevice)
  const [now, setNow] = useState(() => Date.now())
  const overloadUntil = useRef(0)
  const ended = state?.phase === 'ended'

  useEffect(() => {
    arenaDevice.start(1)
    return () => arenaDevice.stop()
  }, [])
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    if (!state) return
    arenaDevice.set(ended ? null : runTarget(state, pendingCard, setup, overloadUntil.current))
  }, [state, pendingCard, setup, ended, now])

  // Overloads arrive from the server; edges react on the key press itself.
  const onEvents = useCallback(events => {
    const overload = (events || []).find(e => e.event === 'run_overload')
    if (overload) overloadUntil.current = Date.now() + (overload.seconds || 10) * 1000
  }, [])
  const onPress = useCallback(type => {
    if (type === 'edge') arenaDevice.slow(...BANK_SLOW)
    if (type === 'cum' && state?.phase !== 'ended') arenaDevice.hold(4000)
  }, [state?.phase])

  return { onEvents, onPress, overloading: now < overloadUntil.current }
}
