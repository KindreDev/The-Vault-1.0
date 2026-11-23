// EroScripts / OFS heatmap palette: speed (position units per second) walks
// black → blue → green → gold → crimson → purple → deep purple, one colour
// stop every 120 units. Shared by every script surface so a script reads the
// same in the library, the standalone player and the video player.
const STOPS = [
  [0, 0, 0],
  [30, 144, 255],
  [34, 139, 34],
  [255, 215, 0],
  [220, 20, 60],
  [147, 112, 219],
  [37, 22, 122],
]
export const HEATMAP_STEP = 120

export function heatColor(speed) {
  const value = Number(speed) || 0
  if (value <= 0) return null
  const scaled = value / HEATMAP_STEP
  const index = Math.min(STOPS.length - 2, Math.floor(scaled))
  const fraction = Math.min(1, scaled - index)
  const [r1, g1, b1] = STOPS[index]
  const [r2, g2, b2] = STOPS[index + 1]
  return `rgb(${Math.round(r1 + (r2 - r1) * fraction)},${Math.round(g1 + (g2 - g1) * fraction)},${Math.round(b1 + (b2 - b1) * fraction)})`
}

export function speedWord(speed) {
  const value = Number(speed) || 0
  if (value <= 0) return 'Still'
  if (value < 120) return 'Slow'
  if (value < 240) return 'Moderate'
  if (value < 360) return 'Fast'
  if (value < 480) return 'Very fast'
  return 'Extreme'
}

/**
 * Client-side twin of backend heatmap() for scripts that never reached the
 * server (a dropped "play once" file). Same bucket shape and maths.
 */
export function computeHeatmap(rawActions, buckets = 400) {
  const actions = (Array.isArray(rawActions) ? rawActions : [])
    .map(a => ({ at: Number(a?.at), pos: Math.max(0, Math.min(100, Number(a?.pos))) }))
    .filter(a => Number.isFinite(a.at) && Number.isFinite(a.pos) && a.at >= 0)
    .sort((a, b) => a.at - b.at)
  if (actions.length < 2 || actions[actions.length - 1].at <= 0) return { bucket_ms: 0, b: [] }
  const end = actions[actions.length - 1].at
  const size = end / buckets
  const distance = new Float64Array(buckets)
  const low = new Float64Array(buckets).fill(101)
  const high = new Float64Array(buckets).fill(-1)
  for (let i = 1; i < actions.length; i++) {
    const { at: t0, pos: p0 } = actions[i - 1]
    const { at: t1, pos: p1 } = actions[i]
    if (t1 <= t0) continue
    const span = t1 - t0
    const first = Math.min(buckets - 1, Math.floor(t0 / size))
    const last = Math.min(buckets - 1, Math.floor(t1 / size))
    for (let b = first; b <= last; b++) {
      const start = Math.max(t0, b * size)
      const stop = Math.min(t1, (b + 1) * size)
      if (stop < start) continue
      distance[b] += Math.abs(p1 - p0) * (stop - start) / span
      const a = p0 + (p1 - p0) * (start - t0) / span
      const z = p0 + (p1 - p0) * (stop - t0) / span
      low[b] = Math.min(low[b], a, z)
      high[b] = Math.max(high[b], a, z)
    }
  }
  const seconds = size / 1000
  const b = Array.from({ length: buckets }, (_, i) => high[i] < 0 ? [0, 0, 0]
    : [Math.round(distance[i] / seconds), Math.round(low[i]), Math.round(high[i])])
  return { bucket_ms: size, b }
}

/** Normalise the server shape ({bucket_ms, b: [[speed,min,max]]}). */
export function heatmapBuckets(heatmap) {
  const buckets = Array.isArray(heatmap?.b) ? heatmap.b : []
  const bucketMs = Number(heatmap?.bucket_ms) || 0
  return { buckets, bucketMs }
}
