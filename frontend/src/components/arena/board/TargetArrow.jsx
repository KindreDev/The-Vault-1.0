import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// While you aim an attack: a curved arrow from your girl to the cursor, like the
// attack arrows in Hearthstone and Runeterra. Purely visual, clicks pass through.
export default function TargetArrow({ uid }) {
  const [pts, setPts] = useState(null)
  useEffect(() => {
    if (!uid) { setPts(null); return undefined }
    const source = () => {
      const el = document.querySelector(`.arena-mat [data-uid="${uid}"] .arena-card-wrap`)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height * 0.35 }
    }
    let mouse = null
    const move = e => {
      mouse = { x: e.clientX, y: e.clientY }
      const s = source()
      if (s) setPts({ s, m: mouse })
    }
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [uid])
  if (!uid || !pts) return null
  const { s, m } = pts
  const dx = m.x - s.x
  const dy = m.y - s.y
  const len = Math.hypot(dx, dy)
  if (len < 30) return null
  // Bend the arrow upward like a thrown punch.
  const cx = s.x + dx / 2 - dy * 0.18
  const cy = s.y + dy / 2 - Math.abs(dx) * 0.18 - 40
  const angle = Math.atan2(m.y - cy, m.x - cx) * 180 / Math.PI
  return createPortal(
    <svg className="arena-arrow" width="100%" height="100%" aria-hidden="true">
      <defs>
        <linearGradient id="arena-arrow-g" x1={s.x} y1={s.y} x2={m.x} y2={m.y} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff3b4e" stopOpacity=".15" />
          <stop offset="1" stopColor="#ff6b7d" />
        </linearGradient>
      </defs>
      <path className="glow" d={`M${s.x},${s.y} Q${cx},${cy} ${m.x},${m.y}`} />
      <path className="line" d={`M${s.x},${s.y} Q${cx},${cy} ${m.x},${m.y}`} stroke="url(#arena-arrow-g)" />
      <g transform={`translate(${m.x},${m.y}) rotate(${angle})`}>
        <path className="head" d="M6,0 L-22,-15 L-14,0 L-22,15 Z" />
      </g>
    </svg>,
    document.body,
  )
}
