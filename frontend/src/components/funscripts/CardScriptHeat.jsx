import React, { useMemo } from 'react'
import { heatColor } from '../../lib/scriptHeatmap'

/**
 * <CardScriptHeat /> — a thin heatmap strip along the bottom of a scripted
 * video's card. Same palette as every other script surface, drawn as one
 * gradient so a page of 100 cards stays one element each.
 *
 * `heat` is the /funscripts/thumb-heatmaps shape: { s: [speed…], end_ms }.
 * When the video runs longer than its script, the strip stops where the
 * script does so its timeline lines up with the video's.
 */
export const CARD_HEAT_HEIGHT = 12

export default function CardScriptHeat({ heat, duration, height = CARD_HEAT_HEIGHT }) {
  const background = useMemo(() => {
    const speeds = heat?.s || []
    if (!speeds.length) return null
    const n = speeds.length
    const stops = speeds.map((speed, i) => {
      const color = heatColor(speed) || 'rgba(0,0,0,0)'
      return `${color} ${(i / n * 100).toFixed(2)}% ${((i + 1) / n * 100).toFixed(2)}%`
    })
    return `linear-gradient(to right, ${stops.join(', ')})`
  }, [heat])

  if (!background) return null
  const videoMs = Number(duration) > 0 ? Number(duration) * 1000 : 0
  const width = videoMs && heat.end_ms ? Math.min(100, Math.max(8, heat.end_ms / videoMs * 100)) : 100

  return (
    <div aria-hidden className="absolute left-0 right-0 bottom-0 pointer-events-none"
         style={{ height, zIndex: 4, background: 'rgba(0,0,0,0.55)' }}>
      <div style={{ width: `${width}%`, height: '100%', background }} />
    </div>
  )
}
