import { useEffect, useRef, useState } from 'react'
import { centerOf, fx } from './Fx'

const HITSTOP_MS = 80
const cssVar = name => getComputedStyle(document.querySelector('.arena-root') || document.body).getPropertyValue(name).trim() || '#ff4d6d'

// Wait for an element (cards can mount a beat later than the state says).
function whenThere(selector, fn, tries = 16) {
  const el = document.querySelector(selector)
  if (el && el.getBoundingClientRect().width) { fn(el); return null }
  if (tries <= 0) return null
  return setTimeout(() => whenThere(selector, fn, tries - 1), 100)
}

// Battle board impact effects (rules §10.7, polish): watches the match state and
// fires sparks, numbers, flashes, rings and dust. Returns the classes for the
// board root: a short hit-stop, then the shake (and a camera punch on big hits).
export function useBoardFx({ state, perfFx = [], bursts = [] }) {
  const [cls, setCls] = useState('')
  const prevHp = useRef(null)
  const seen = useRef({ perf: new Set(), burst: new Set(), uids: null, log: null, result: false })
  const herHp = state?.her?.hp
  const yourHp = state?.player?.hp

  // Stamina hits: freeze, sparks + number at the portrait, flash on big ones.
  useEffect(() => {
    const prev = prevHp.current
    prevHp.current = { her: herHp, you: yourHp }
    if (!prev || herHp == null) return undefined
    const dHer = prev.her - herHp
    const dYou = prev.you - yourHp
    if (dHer <= 0 && dYou <= 0) return undefined
    const big = Math.max(dHer, dYou)
    setCls('hitstop')
    const t1 = setTimeout(() => {
      if (dYou > 0) {
        const c = centerOf('.arena-you .frame')
        if (c) {
          fx.sparks(c.x, c.y, { color: '#ff4d6d', count: 16 + dYou, power: 1 + dYou / 25 })
          fx.number(c.x, c.y - 50, `−${dYou}`, { color: '#ff5a6e', size: 48 + Math.min(40, dYou) })
        }
        if (dYou >= 10) fx.flash('#ff1f4b', Math.min(0.5, 0.18 + dYou / 60))
      }
      if (dHer > 0) {
        const c = centerOf('.arena-her-portrait', 0.42)
        if (c) {
          fx.sparks(c.x, c.y, { color: cssVar('--arena-you'), count: 18 + dHer, power: 1 + dHer / 25 })
          fx.number(c.x, c.y, `−${dHer}`, { color: '#ffd27a', size: 58 + Math.min(48, dHer) })
        }
        if (dHer >= 15) fx.flash(cssVar('--arena-her'), Math.min(0.42, 0.14 + dHer / 70))
      }
      setCls(`${dYou > 0 ? 'shake-you' : 'shake-her'}${big >= 25 ? ' punch' : ''}`)
    }, HITSTOP_MS)
    const t2 = setTimeout(() => setCls(''), HITSTOP_MS + 540)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [herHp, yourHp])

  // Damage on a girl: sparks on her card (the number is already on the card).
  useEffect(() => {
    for (const p of perfFx) {
      if (seen.current.perf.has(p.id)) continue
      seen.current.perf.add(p.id)
      if (p.source === 'fluster') continue
      const c = centerOf(`.arena-mat [data-uid="${p.uid}"] .arena-card-wrap`, 0.4)
      if (!c) continue
      const hers = !!document.querySelector(`.arena-field.her [data-uid="${p.uid}"]`)
      fx.sparks(c.x, c.y, { color: hers ? cssVar('--arena-you') : cssVar('--arena-her'), count: 12 + (p.amount || 0), power: 0.9 })
    }
  }, [perfFx])

  // A girl flustered off the board: embers while her card burns away in her slot (CSS).
  useEffect(() => {
    for (const b of bursts) {
      if (!b.burning || seen.current.burst.has(b.id)) continue
      seen.current.burst.add(b.id)
      setTimeout(() => {
        const c = centerOf(`.arena-mat [data-uid="${b.uid}"].leaving .arena-card-wrap`)
        if (!c) return
        fx.embers(c.x, c.y + c.h * 0.2, { count: 30, spread: c.w * 0.6 })
        fx.ring(c.x, c.y + c.h * 0.45, { color: '#ff9a3d', radius: c.w, width: 5 })
      }, 260)
    }
  }, [bursts])

  // Cards landing on the board: shockwave ring and dust (after the drop-in).
  const fieldKey = state ? [...state.player.field, ...state.her.field].map(s => s.uid).join(',') : ''
  useEffect(() => {
    if (!state) return undefined
    const now = new Set(fieldKey ? fieldKey.split(',') : [])
    const before = seen.current.uids
    seen.current.uids = now
    if (!before) return undefined
    const timers = []
    for (const uid of now) {
      if (before.has(uid)) continue
      timers.push(whenThere(`.arena-mat [data-uid="${uid}"] .arena-card-wrap`, el => {
        timers.push(setTimeout(() => {
          const c = centerOf(el, 1)
          if (!c) return
          fx.ring(c.x, c.y, { color: '#ffd27a', radius: c.w * 0.95, width: 6 })
          fx.dust(c.x, c.y, { spread: c.w * 0.6 })
        }, 300))
      }))
    }
    return () => timers.forEach(id => id && clearTimeout(id))
    // fieldKey stands for the two fields
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldKey])

  // A girl Covering: shield clang (white flash ring) on her card.
  const logLength = state?.log?.length ?? 0
  useEffect(() => {
    if (!state) return
    const before = seen.current.log
    seen.current.log = logLength
    if (before == null || logLength <= before) return
    for (const entry of state.log.slice(before)) {
      if (entry.kind !== 'cover' || !entry.uid) continue
      const c = centerOf(`.arena-mat [data-uid="${entry.uid}"] .arena-card-wrap`, 0.45)
      if (!c) continue
      fx.ring(c.x, c.y, { color: '#ffffff', radius: c.w * 0.8, width: 8, life: 380 })
      fx.sparks(c.x, c.y, { color: '#dff3ff', count: 20, power: 1.1 })
    }
    // only new log lines matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logLength])

  // The end: gold burst over her portrait when you win, a dark flash when you lose.
  const winner = state?.result?.winner
  useEffect(() => {
    if (!winner || seen.current.result) return
    seen.current.result = true
    if (winner === 'player') {
      const c = centerOf('.arena-her-portrait', 0.4)
      if (c) {
        fx.sparks(c.x, c.y, { color: '#ffd27a', count: 70, power: 1.7 })
        fx.embers(c.x, c.y, { color: '#ffd27a', count: 40, spread: c.w * 0.6 })
        fx.ring(c.x, c.y, { color: '#ffd27a', radius: c.w * 1.1, width: 9, life: 800 })
      }
      fx.flash('#ffd27a', 0.38, 700)
    } else {
      fx.flash('#5a0010', 0.5, 900)
    }
  }, [winner])

  return cls
}

// Edge Run: gold sparks when you bank, a red flash and sparks on overload.
export function useRunFx(state) {
  const seenLog = useRef(null)
  const logLength = state?.log?.length ?? 0
  useEffect(() => {
    if (!state) return
    const before = seenLog.current
    seenLog.current = logLength
    if (before == null || logLength <= before) return
    for (const entry of state.log.slice(before)) {
      if (entry.kind === 'bank' || entry.kind === 'dare') {
        const c = centerOf('.arena-heat .banked')
        if (c) {
          fx.sparks(c.x, c.y, { color: '#ffd27a', count: 20 + Math.min(40, Math.round((entry.points || 0) / 4)), power: 1.1 })
          fx.number(c.x, c.y - 30, `+${entry.points}`, { color: '#ffd27a', size: 52 })
        }
      } else if (entry.kind === 'overload') {
        const c = centerOf('.arena-heat .gauge')
        if (c) fx.sparks(c.x + c.w * 0.45, c.y, { color: '#ff2d55', count: 40, power: 1.5 })
        fx.flash('#ff1f4b', 0.5, 600)
      } else if (entry.kind === 'pick') {
        const c = centerOf('.arena-run .arena-stage', 0.5)
        if (c) fx.ring(c.x, c.y, { color: '#ffb35a', radius: 160, width: 5 })
      }
    }
    // only new log lines matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logLength])
}
