import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarRange, ChevronDown } from 'lucide-react'
import { insightsApi } from '../../lib/api'
import { useVaultStore } from '../../store/vault'
import { useT } from '../../i18n'

const PREF_KEY = 'vault.hof.subscriptionPeriod'
const keyOf = (o) => (o ? `${o.year}-${o.month}` : '')

function readPref() {
  try { return localStorage.getItem(PREF_KEY) || '' } catch { return '' }
}
function savePref(value) {
  try { localStorage.setItem(PREF_KEY, value) } catch { /* private mode */ }
}

function monthLabel(o, locale) {
  return new Date(o.year, o.month - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' })
}

// Themed dropdown portaled to <body>: the page sits inside an animated
// (transformed) container, which would break a fixed menu rendered in place.
function PeriodPicker({ options, value, onChange }) {
  const t = useT()
  const locale = useVaultStore(s => s.locale)
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const current = options.find(o => keyOf(o) === value)

  useLayoutEffect(() => {
    if (!open) return
    const place = () => setRect(triggerRef.current?.getBoundingClientRect() ?? null)
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  useEffect(() => {
    if (open) menuRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' })
  }, [open, rect])

  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(v => !v)}
              className="flex items-center gap-2 px-4 py-2 rounded-full text-[16px] font-medium cursor-pointer"
              style={{ background: 'rgba(255,255,255,0.05)', border: `0.5px solid ${open ? 'color-mix(in srgb, var(--c-amber) 50%, transparent)' : 'rgba(255,255,255,0.12)'}`, color: 'rgba(255,255,255,0.88)' }}>
        <CalendarRange size={15} style={{ color: 'var(--c-amber)' }} />
        {current ? monthLabel(current, locale) : t('Pick a month')}
        <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && rect && createPortal(
        <div ref={menuRef} className="fixed z-[200] rounded-[12px] overflow-y-auto shadow-2xl animate-menu-pop"
             style={{ top: rect.bottom + 6, left: Math.max(8, rect.right - 260), width: 260, maxHeight: 340,
                      background: '#1e1e1e', border: '0.5px solid rgba(255,255,255,0.15)', scrollbarWidth: 'thin' }}>
          {options.map(o => {
            const selected = keyOf(o) === value
            return (
              <button key={keyOf(o)} type="button" data-selected={selected}
                      onClick={() => { onChange(keyOf(o)); setOpen(false) }}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-[16px] text-left cursor-pointer hover:bg-[rgba(255,255,255,0.06)]"
                      style={{ background: selected ? 'color-mix(in srgb, var(--c-amber) 16%, transparent)' : undefined,
                               color: selected ? 'var(--c-amber-text)' : 'rgba(255,255,255,0.8)' }}>
                <span>{monthLabel(o, locale)}</span>
                <span className="text-white/35">{o.galleries}</span>
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </>
  )
}

// Best photos, videos and galleries from the galleries of one paid month,
// on the page's current period. renderBoard draws the boards with the
// page's own Tiered sections and cards, so they match the rest of the HoF.
export default function SubscriptionPeriodHof({ period, ago = 0, renderBoard }) {
  const t = useT()
  const { data: options = [] } = useQuery({
    queryKey: ['insights', 'subscription-periods'],
    queryFn: () => insightsApi.subscriptionPeriods().then(r => r.data),
    staleTime: 600000,
  })
  const [picked, setPicked] = useState(readPref)
  const value = options.some(o => keyOf(o) === picked) ? picked : keyOf(options[0])
  const [year, month] = value ? value.split('-').map(Number) : [null, null]
  const board = useQuery({
    queryKey: ['insights', 'subscription-period-hof', year, month, period, ago],
    queryFn: () => insightsApi.subscriptionPeriodHof(year, month, period, ago, 30).then(r => r.data),
    enabled: !!year, staleTime: 60000,
  })
  const choose = (v) => { setPicked(v); savePref(v) }

  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: 'color-mix(in srgb, var(--c-amber) 12%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 30%, transparent)' }}>
          <CalendarRange size={17} style={{ color: 'var(--c-amber)' }} />
        </div>
        <div className="mr-auto">
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]">{t('Subscription period Hall of Fame')}</div>
          <div className="text-[16px] text-[rgba(255,255,255,0.4)]">{t('The best of one paid month: its most gooned shots and sets.')}</div>
        </div>
        {options.length > 0 && <PeriodPicker options={options} value={value} onChange={choose} />}
      </div>
      {!options.length ? (
        <p className="text-[16px] text-white/40">{t('No gallery has a subscription period set yet.')}</p>
      ) : board.isPending ? (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          {[0, 1, 2].map(i => <div key={i} className="skeleton rounded-[10px]" style={{ height: 390 }} />)}
        </div>
      ) : board.isError ? (
        <button type="button" onClick={() => board.refetch()} className="w-fit px-4 py-2 rounded-[10px] text-[16px] font-semibold"
                style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)', color: 'var(--c-amber-text)' }}>{t('Retry')}</button>
      ) : !(board.data.photos.length || board.data.videos.length) ? (
        <p className="text-[16px] text-white/40">{t('Nothing from this month has views, edges or cums in this period yet.')}</p>
      ) : renderBoard({
        media: [...board.data.photos, ...board.data.videos].sort((a, b) => b.score - a.score).slice(0, 30),
        galleries: board.data.galleries,
      })}
    </section>
  )
}
