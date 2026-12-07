import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// Game-styled tooltips for the Arena: any element with data-tip="…" shows its
// text in a themed bubble after a short hover (instead of the browser's title box).
const DELAY = 260

export default function ArenaTips() {
  const [tip, setTip] = useState(null)
  useEffect(() => {
    let timer = null
    let current = null
    const hide = () => { clearTimeout(timer); current = null; setTip(null) }
    const over = e => {
      const el = e.target instanceof Element ? e.target.closest('[data-tip]') : null
      if (el === current) return
      clearTimeout(timer)
      current = el
      setTip(null)
      const text = el?.getAttribute('data-tip')
      if (!text) return
      timer = setTimeout(() => {
        if (!el.isConnected) return
        const r = el.getBoundingClientRect()
        const below = r.top < 90
        const x = Math.min(window.innerWidth - 170, Math.max(170, r.left + r.width / 2))
        setTip({ text, x, y: below ? r.bottom + 10 : r.top - 10, below })
      }, DELAY)
    }
    document.addEventListener('mouseover', over)
    document.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mouseover', over)
      document.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])
  if (!tip) return null
  return createPortal(
    <div className={`arena-tip ${tip.below ? 'below' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>,
    document.body,
  )
}
