/**
 * <HonoursPanel /> — the Hall of Fame crowns board shared by the creator,
 * gallery and media stats modals. Every crown minted a one-off card, so this
 * sits above the panel grid and spans it.
 */
import React from 'react'
import { Crown } from 'lucide-react'
import { useT } from '../../i18n'

const num = (n) => (n ?? 0).toLocaleString()

// Crowns ladder by how long a window was held, not by rank — so the colours
// follow the card tier each one mints at.
const CROWN_META = {
  day:     { label: 'Daily',    color: 'var(--c-accent)', ring: 'color-mix(in srgb, var(--c-accent) 40%, transparent)' },
  week:    { label: 'Weekly',   color: '#FFD700', ring: 'rgba(255,215,0,0.4)' },
  month:   { label: 'Monthly',  color: '#E0B0FF', ring: 'rgba(224,176,255,0.42)' },
  alltime: { label: 'All-time', color: '#FF8FB1', ring: 'rgba(255,143,177,0.42)' },
}

function crownDate(c) {
  if (c.period_type === 'month') {
    const [y, m] = c.period_key.split('-')
    return new Date(y, Number(m) - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }
  if (c.period_type === 'week') return `Week ${c.period_key.split('-W')[1]}, ${c.period_key.split('-')[0]}`
  // Day keys are plain dates; all-time keys are the reign's start timestamp.
  const d = c.period_type === 'day' ? new Date(`${c.period_key}T00:00:00`) : new Date(c.period_key)
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

export default function HonoursPanel({ crowns, subtitle, beatTitle }) {
  const t = useT()
  if (!crowns?.total) return null
  const { total, counts, crowns: list } = crowns
  return (
    <div className="rounded-[14px] p-6 mb-6"
         style={{ background: 'color-mix(in srgb, var(--c-amber) 5%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 28%, transparent)' }}>
      <div className="flex items-center gap-3 mb-5">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 40%, transparent)' }}>
          <Crown size={17} style={{ color: 'var(--c-amber-text)' }} />
        </div>
        <div>
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]">{t('Honours')}</div>
          <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.35)' }}>{t(subtitle)}</div>
        </div>
      </div>

      <div className="flex items-center gap-8 flex-wrap mb-5">
        <div>
          <div style={{ fontSize: 46, fontWeight: 800, color: 'var(--c-amber-text)', lineHeight: 1 }}>{total}</div>
          <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)' }}>
            {t('{count} crowns total', { count: total })}
          </div>
        </div>
        {Object.entries(CROWN_META).map(([k, meta]) => (
          (counts?.[k] ?? 0) > 0 && (
            <div key={k} className="px-4 py-2.5 rounded-[12px]"
                 style={{ background: `color-mix(in srgb, ${meta.color} 8%, transparent)`, border: `0.5px solid ${meta.ring}` }}>
              <div style={{ fontSize: 26, fontWeight: 800, color: meta.color, lineHeight: 1 }}>
                {counts[k]}
              </div>
              <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.45)' }}>{t(meta.label)}</div>
            </div>
          )
        ))}
      </div>

      <div className="flex flex-col gap-1.5" style={{ maxHeight: 236, overflowY: 'auto' }}>
        {list.map(c => {
          const meta = CROWN_META[c.period_type] ?? CROWN_META.day
          return (
            <div key={c.id} className="flex items-center gap-3 px-3 py-2 rounded-[9px]"
                 style={{ background: 'rgba(255,255,255,0.025)' }}>
              <Crown size={15} style={{ color: meta.color, flexShrink: 0 }} />
              <span style={{ fontSize: 16, fontWeight: 700, color: meta.color, minWidth: 66 }}>
                {t(meta.label)}
              </span>
              <span style={{ fontSize: 16, color: 'rgba(255,255,255,0.78)', flex: 1 }}>
                {crownDate(c)}
              </span>
              {c.field_size > 1 && (
                <span style={{ fontSize: 16, color: 'rgba(255,255,255,0.35)' }} title={t(beatTitle)}>
                  {t('beat {count}', { count: c.field_size - 1 })}
                </span>
              )}
              <span style={{ fontSize: 16, color: 'rgba(255,255,255,0.25)', minWidth: 64, textAlign: 'right' }}>
                {num(c.score)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
