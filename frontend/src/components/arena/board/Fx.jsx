import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

// Impact effects for the Arena boards: one full-screen canvas for particles
// (sparks, embers, dust, rings, damage numbers) and one div for screen flashes.
// Call fx.* from anywhere; nothing draws while nothing is alive.
const parts = []
let canvas = null
let flashEl = null
let raf = 0
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function loop() {
  raf = 0
  if (!canvas) { parts.length = 0; return }
  const ctx = canvas.getContext('2d')
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr)
  const now = performance.now()
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const p = parts[i]
    const k = (now - p.born) / p.life
    if (k >= 1) { parts.splice(i, 1); continue }
    p.draw(ctx, k, p)
  }
  if (parts.length) raf = requestAnimationFrame(loop)
}
function add(p) {
  if (!canvas || reduced()) return
  p.born = performance.now()
  parts.push(p)
  if (!raf) raf = requestAnimationFrame(loop)
}

function spark(x, y, color, power) {
  const a = Math.random() * Math.PI * 2
  const v = (4 + Math.random() * 9) * power
  let px = x
  let py = y
  let vx = Math.cos(a) * v
  let vy = Math.sin(a) * v - 2 * power
  let last = performance.now()
  add({
    life: 420 + Math.random() * 420,
    draw(ctx, k) {
      const now = performance.now()
      const dt = Math.min(3, (now - last) / 16.7)
      last = now
      const ox = px
      const oy = py
      vx *= 0.94 ** dt
      vy = vy * 0.94 ** dt + 0.35 * dt
      px += vx * dt
      py += vy * dt
      ctx.globalCompositeOperation = 'lighter'
      ctx.strokeStyle = color
      ctx.globalAlpha = 1 - k
      ctx.lineWidth = 4.2 * (1 - k) + 1
      ctx.shadowColor = color
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.moveTo(ox - vx * 2.6, oy - vy * 2.6)
      ctx.lineTo(px, py)
      ctx.stroke()
      ctx.shadowBlur = 0
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    },
  })
}

export const fx = {
  // A burst of hot streaks from an impact point.
  sparks(x, y, { color = '#ffd27a', count = 26, power = 1 } = {}) {
    for (let i = 0; i < count; i += 1) spark(x, y, i % 3 ? color : '#fff6e0', power)
  },
  // Slow glowing dots drifting up (burn-away, wins).
  embers(x, y, { color = '#ff9a3d', count = 18, spread = 80 } = {}) {
    for (let i = 0; i < count; i += 1) {
      const sx = x + (Math.random() - 0.5) * spread * 2
      const sy = y + (Math.random() - 0.5) * spread
      const drift = (Math.random() - 0.5) * 40
      const rise = 60 + Math.random() * 120
      const r = 2.5 + Math.random() * 4
      add({
        life: 900 + Math.random() * 900,
        draw(ctx, k) {
          ctx.globalCompositeOperation = 'lighter'
          ctx.globalAlpha = Math.sin(Math.PI * k) * 0.9
          const g = ctx.createRadialGradient(sx + drift * k, sy - rise * k, 0, sx + drift * k, sy - rise * k, r * 3)
          g.addColorStop(0, '#fff3d6')
          g.addColorStop(0.4, color)
          g.addColorStop(1, 'rgba(0,0,0,0)')
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(sx + drift * k, sy - rise * k, r * 3, 0, Math.PI * 2)
          ctx.fill()
          ctx.globalAlpha = 1
          ctx.globalCompositeOperation = 'source-over'
        },
      })
    }
  },
  // An expanding shockwave ring (card slam, shield clang, wins).
  ring(x, y, { color = '#ffd27a', radius = 110, width = 6, life = 520 } = {}) {
    add({
      life,
      draw(ctx, k) {
        const e = 1 - (1 - k) ** 3
        ctx.globalCompositeOperation = 'lighter'
        ctx.globalAlpha = (1 - k) * 0.9
        ctx.strokeStyle = color
        ctx.lineWidth = width * (1 - k) + 1
        ctx.beginPath()
        ctx.ellipse(x, y, radius * e, radius * e * 0.55, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
      },
    })
  },
  // Dust puffing sideways where a card lands.
  dust(x, y, { spread = 70, count = 14 } = {}) {
    for (let i = 0; i < count; i += 1) {
      const dir = i % 2 ? 1 : -1
      const vx = dir * (20 + Math.random() * spread)
      const vy = -(5 + Math.random() * 22)
      const r = 6 + Math.random() * 10
      add({
        life: 600 + Math.random() * 400,
        draw(ctx, k) {
          const e = 1 - (1 - k) ** 2
          ctx.globalAlpha = (1 - k) * 0.35
          ctx.fillStyle = '#d9c3a0'
          ctx.beginPath()
          ctx.arc(x + vx * e, y + vy * e, r * (0.6 + k), 0, Math.PI * 2)
          ctx.fill()
          ctx.globalAlpha = 1
        },
      })
    }
  },
  // A big damage number that punches in and floats up.
  number(x, y, text, { color = '#ff4d6d', size = 64 } = {}) {
    add({
      life: 1100,
      draw(ctx, k) {
        const pop = k < 0.12 ? 0.6 + (k / 0.12) * 0.6 : 1.2 - Math.min(0.2, (k - 0.12) * 0.6)
        ctx.save()
        ctx.translate(x, y - 50 * k)
        ctx.scale(pop, pop)
        ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1
        ctx.font = `900 ${size}px "Arena Display", "Barlow Condensed", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.lineJoin = 'round'
        ctx.lineWidth = Math.max(5, size / 9)
        ctx.strokeStyle = 'rgba(10, 4, 8, .95)'
        ctx.strokeText(text, 0, 0)
        ctx.fillStyle = color
        ctx.shadowColor = color
        ctx.shadowBlur = 18
        ctx.fillText(text, 0, 0)
        ctx.restore()
      },
    })
  },
  // A short full-screen color flash.
  flash(color = '#ff2d55', alpha = 0.3, ms = 260) {
    if (!flashEl || reduced()) return
    flashEl.style.transition = 'none'
    flashEl.style.background = `radial-gradient(ellipse at center, transparent 30%, ${color})`
    flashEl.style.opacity = String(alpha)
    requestAnimationFrame(() => {
      flashEl.style.transition = `opacity ${ms}ms ease-out`
      flashEl.style.opacity = '0'
    })
  },
}

// Center of the first element matching a selector, in viewport pixels.
export function centerOf(selector, yAt = 0.5) {
  const el = typeof selector === 'string' ? document.querySelector(selector) : selector
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (!r.width) return null
  return { x: r.left + r.width / 2, y: r.top + r.height * yAt, w: r.width, h: r.height }
}

export default function FxCanvas() {
  const ref = useRef(null)
  const flash = useRef(null)
  useEffect(() => {
    const c = ref.current
    const size = () => {
      const dpr = window.devicePixelRatio || 1
      c.width = Math.round(window.innerWidth * dpr)
      c.height = Math.round(window.innerHeight * dpr)
    }
    size()
    canvas = c
    flashEl = flash.current
    window.addEventListener('resize', size)
    return () => {
      window.removeEventListener('resize', size)
      if (canvas === c) { canvas = null; flashEl = null; parts.length = 0 }
    }
  }, [])
  return createPortal(
    <>
      <div ref={flash} className="arena-fx-flash" aria-hidden="true" />
      <canvas ref={ref} className="arena-fx" aria-hidden="true" />
    </>,
    document.body,
  )
}
