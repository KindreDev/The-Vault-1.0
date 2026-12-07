import { useEffect } from 'react'

// Cards and plates lean toward the pointer (any element with .ah-tilt).
// One listener for the whole hub; the lean is two CSS variables the styles use.
const MAX_DEG = 7

export default function ArenaTilt() {
  useEffect(() => {
    let current = null
    const reset = el => { el.style.removeProperty('--rx'); el.style.removeProperty('--ry') }
    const move = e => {
      const el = e.target instanceof Element ? e.target.closest('.ah-tilt') : null
      if (current && current !== el) reset(current)
      current = el
      if (!el) return
      const r = el.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width - 0.5
      const y = (e.clientY - r.top) / r.height - 0.5
      el.style.setProperty('--ry', `${(x * MAX_DEG * 2).toFixed(2)}deg`)
      el.style.setProperty('--rx', `${(-y * MAX_DEG * 2).toFixed(2)}deg`)
    }
    const leave = () => { if (current) reset(current); current = null }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerleave', leave)
    return () => {
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerleave', leave)
      if (current) reset(current)
    }
  }, [])
  return null
}

// Embers drifting up behind the hub (decoration only).
const EMBERS = Array.from({ length: 22 }, (_, i) => ({
  x: (i * 47) % 100,
  size: 3 + ((i * 7) % 5),
  dur: 9 + ((i * 13) % 9),
  delay: -((i * 3.7) % 14),
  drift: ((i % 5) - 2) * 18,
}))

export function Embers() {
  return (
    <div className="ah-embers" aria-hidden="true">
      {EMBERS.map((e, i) => (
        <i key={i} style={{ left: `${e.x}%`, width: e.size, height: e.size, animationDuration: `${e.dur}s`, animationDelay: `${e.delay}s`, '--drift': `${e.drift}px` }} />
      ))}
    </div>
  )
}
