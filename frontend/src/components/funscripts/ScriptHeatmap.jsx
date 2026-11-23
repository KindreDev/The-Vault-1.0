import React, { useEffect, useMemo, useRef, useState } from 'react'
import { heatColor, heatmapBuckets, speedWord } from '../../lib/scriptHeatmap'
import { useT } from '../../i18n'
import './scriptHeatmap.css'

function formatTime(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = String(value % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// Normalise actions from any surface: player payloads use {at, pos}; the
// library's stored waveform is flat and delta-encoded,
// [at0, pos0, gap1, pos1, …] (gap = ms since the previous point).
function toPoints(actions) {
  if (!Array.isArray(actions) || actions.length < 2) return []
  if (typeof actions[0] === 'number') {
    const out = []
    let at = 0
    for (let i = 0; i + 1 < actions.length; i += 2) {
      at += Number(actions[i]) || 0
      out.push([at, Number(actions[i + 1]) || 0])
    }
    return out
  }
  return actions.map(a => Array.isArray(a) ? [Number(a[0]), Number(a[1])] : [Number(a?.at), Number(a?.pos)])
    .filter(([at, pos]) => Number.isFinite(at) && Number.isFinite(pos))
}

/**
 * EroScripts-style script heatmap, in two layers:
 *  - a smooth speed-coloured band across the top, for intensity at a glance;
 *  - below it the actual stroke line, each segment coloured by its own speed,
 *    over a dimmed wash of the same colours.
 * With no actions (an old record not yet re-analysed) the lower layer falls
 * back to per-bucket stroke-range bars, so nothing ever renders blank.
 *
 * `duration` is the timeline the strip spans in seconds (the video length in
 * the player, the script length elsewhere). `onSeek(seconds)` makes it a
 * scrubber; hovering shows time and speed. `stats` adds the EroScripts
 * readout on the right when there is room for it.
 */
export default function ScriptHeatmap({
  heatmap, actions = null, stats = null, duration, currentTime = null, onSeek = null, height = 32,
  showRange = true, className = '', rounded = 6, label,
}) {
  const t = useT()
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null)
  const { buckets, bucketMs } = useMemo(() => heatmapBuckets(heatmap), [heatmap])
  const points = useMemo(() => toPoints(actions), [actions])
  const scriptSeconds = Math.max((buckets.length * bucketMs) / 1000, points.length ? points[points.length - 1][0] / 1000 : 0)
  const span = Math.max(Number(duration) || 0, scriptSeconds, 0.001)

  useEffect(() => {
    const node = wrapRef.current
    if (!node) return undefined
    const update = () => setWidth(node.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !width) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (!buckets.length || !bucketMs) return

    // Speed at any moment, interpolated between bucket centres so the band
    // blends smoothly instead of stepping bucket to bucket.
    const bucketSec = bucketMs / 1000
    const speedAt = seconds => {
      const f = seconds / bucketSec - 0.5
      if (f <= 0) return buckets[0][0]
      const i = Math.floor(f)
      if (i >= buckets.length - 1) return buckets[buckets.length - 1][0]
      const k = f - i
      return buckets[i][0] * (1 - k) + buckets[i + 1][0] * k
    }
    const scriptEndX = Math.min(width, (buckets.length * bucketSec / span) * width)
    const band = showRange ? Math.max(4, Math.round(height * 0.34)) : height
    const lowerTop = band
    const lowerH = height - band

    for (let x = 0; x < scriptEndX; x++) {
      const color = heatColor(speedAt(((x + 0.5) / width) * span))
      if (!color) continue
      ctx.fillStyle = color
      ctx.fillRect(x, 0, 1, band)
      if (lowerH > 0) {
        ctx.globalAlpha = 0.22
        ctx.fillRect(x, lowerTop, 1, lowerH)
        ctx.globalAlpha = 1
      }
    }
    if (lowerH <= 0) return
    // A hairline between the band and the stroke area, as on EroScripts.
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.fillRect(0, lowerTop, scriptEndX, 1)

    const yOf = pos => lowerTop + 1.5 + (1 - Math.max(0, Math.min(100, pos)) / 100) * (lowerH - 3)
    if (points.length >= 2) {
      ctx.lineWidth = height >= 48 ? 1.4 : 1.1
      ctx.lineJoin = 'round'
      for (let i = 1; i < points.length; i++) {
        const [t0, p0] = points[i - 1]
        const [t1, p1] = points[i]
        if (t1 <= t0) continue
        const x0 = (t0 / 1000 / span) * width
        const x1 = (t1 / 1000 / span) * width
        if (x1 < 0 || x0 > width) continue
        ctx.strokeStyle = heatColor(Math.abs(p1 - p0) / ((t1 - t0) / 1000)) || 'rgba(255,255,255,0.35)'
        ctx.beginPath()
        ctx.moveTo(x0, yOf(p0))
        ctx.lineTo(x1, yOf(p1))
        ctx.stroke()
      }
    } else {
      const pxPerBucket = (bucketSec / span) * width
      buckets.forEach(([speed, low, high], index) => {
        const color = heatColor(speed)
        if (!color && high <= 0) return
        const x = (index * bucketSec / span) * width
        ctx.fillStyle = color || 'rgba(255,255,255,0.18)'
        const top = yOf(Math.max(high, low + 4))
        ctx.fillRect(x, top, Math.max(1, pxPerBucket + 0.6), Math.max(2, yOf(low) - top))
      })
    }
  }, [buckets, bucketMs, points, span, width, height, showRange])

  const progress = currentTime == null ? null : Math.max(0, Math.min(1, currentTime / span))

  const locate = event => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect || !rect.width) return null
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const seconds = fraction * span
    const index = bucketMs ? Math.floor((seconds * 1000) / bucketMs) : -1
    const bucket = buckets[index]
    return { fraction, seconds, speed: bucket ? bucket[0] : 0, x: event.clientX - rect.left }
  }

  if (!buckets.length) {
    return <div className={`script-heatmap script-heatmap-empty ${className}`} style={{ height, borderRadius: rounded }}>{t('Heatmap unavailable')}</div>
  }

  const strip = <div
    ref={wrapRef}
    className={`script-heatmap ${onSeek ? 'is-seekable' : ''} ${className}`}
    style={{ height, borderRadius: rounded }}
    role={onSeek ? 'slider' : 'img'}
    aria-label={label || t('Script heatmap')}
    aria-valuemin={onSeek ? 0 : undefined}
    aria-valuemax={onSeek ? Math.round(span) : undefined}
    aria-valuenow={onSeek && currentTime != null ? Math.round(currentTime) : undefined}
    onMouseMove={event => setHover(locate(event))}
    onMouseLeave={() => setHover(null)}
    onMouseDown={event => {
      if (!onSeek) return
      event.stopPropagation()
      const point = locate(event)
      if (point) onSeek(point.seconds)
    }}
    onClick={event => { if (onSeek) event.stopPropagation() }}
  >
    <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    {progress != null && <>
      <div className="script-heatmap-played" style={{ width: `${progress * 100}%` }} />
      <div className="script-heatmap-cursor" style={{ left: `${progress * 100}%` }} />
    </>}
    {hover && <>
      <div className="script-heatmap-hover-line" style={{ left: hover.x }} />
      <div className="script-heatmap-tip" style={{ left: Math.max(40, Math.min((wrapRef.current?.clientWidth || 0) - 40, hover.x)) }}>
        {formatTime(hover.seconds)} · {t(speedWord(hover.speed))}{hover.speed > 0 ? ` ${Math.round(hover.speed)}` : ''}
      </div>
    </>}
  </div>

  if (!stats) return strip
  // EroScripts' readout beside the strip (below it when the space is narrow).
  const readout = [
    ['Duration', formatTime(stats.duration ?? span)],
    ['Actions', Math.round(stats.action_count || 0).toLocaleString()],
    ['Max speed', Math.round(stats.max_speed || 0)],
    ['Avg speed', Math.round(stats.avg_speed || 0)],
  ]
  return <div className="script-heatmap-with-stats">
    {strip}
    <dl className="script-heatmap-stats">
      {readout.map(([name, value]) => <div key={name}><dt>{t(name)}</dt><dd>{value}</dd></div>)}
    </dl>
  </div>
}
