import React from 'react'
import { formatVideoDuration } from './listViews/MediaListView'

/**
 * The video marker on thumbnails: its length, top-right. Replaces the old
 * play-icon overlay. Renders nothing when the length is unknown.
 */
export default function VideoDurationBadge({ seconds, className = 'top-1 right-1' }) {
  if (!(Number(seconds) > 0)) return null
  return <div
    className={`absolute ${className} rounded-md px-1.5 py-0.5 font-semibold leading-none tabular-nums pointer-events-none`}
    style={{
      background: 'rgba(0,0,0,0.82)',
      border: '1px solid color-mix(in srgb, var(--c-accent) 65%, transparent)',
      color: 'var(--c-accent-text)',
      fontSize: 16,
      zIndex: 4,
      boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
    }}>
    {formatVideoDuration(seconds)}
  </div>
}
