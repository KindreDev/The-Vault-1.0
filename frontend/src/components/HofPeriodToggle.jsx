import React, { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronLeft, ChevronRight, Calendar } from 'lucide-react'

export const HOF_PERIODS = [
  { id: 'day',   label: 'Today' },
  { id: 'week',  label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'all',   label: 'All time' },
]

const STORAGE_KEY = 'vault.hofPeriod'

export function loadHofPeriod() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return HOF_PERIODS.some(p => p.id === saved) ? saved : 'all'
  } catch {
    return 'all'
  }
}

export function saveHofPeriod(period) {
  try { localStorage.setItem(STORAGE_KEY, period) } catch {}
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function daysInMonth(year, month) { return new Date(year, month + 1, 0).getDate() }
function startOfWeek(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  s.setDate(s.getDate() - (s.getDay() + 6) % 7)
  return s
}

function isSameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate() }

function agoFromDate(period, target) {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  if (period === 'day') {
    return Math.round((now - target) / 86400000)
  }
  if (period === 'week') {
    const nowWeekStart = startOfWeek(now)
    const targetWeekStart = startOfWeek(target)
    return Math.round((nowWeekStart - targetWeekStart) / (7 * 86400000))
  }
  return (now.getFullYear() - target.getFullYear()) * 12 + (now.getMonth() - target.getMonth())
}

function dateFromAgo(period, ago) {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  if (period === 'day') return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago)
  if (period === 'week') {
    const ws = startOfWeek(now)
    return new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() - ago * 7)
  }
  return new Date(now.getFullYear(), now.getMonth() - ago, 1)
}

function isSameWeek(a, b) {
  const wa = startOfWeek(a), wb = startOfWeek(b)
  return isSameDay(wa, wb)
}

// ── Calendar Popover ─────────────────────────────────────────────────────────

function HofCalendar({ period, ago, historySince, onSelect, onClose }) {
  const selected = dateFromAgo(period, ago)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const [viewYear, setViewYear] = useState(selected.getFullYear())
  const [viewMonth, setViewMonth] = useState(selected.getMonth())
  const ref = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [onClose])

  const prevMonth = () => { if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11) } else setViewMonth(m => m - 1) }
  const nextMonth = () => { if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0) } else setViewMonth(m => m + 1) }

  const handleSelect = useCallback((date) => {
    const a = agoFromDate(period, date)
    if (a >= 0) { onSelect(a); onClose() }
  }, [period, onSelect, onClose])

  const canGoForward = viewYear < today.getFullYear() || (viewYear === today.getFullYear() && viewMonth < today.getMonth())
  const earliest = historySince ?? new Date(2026, 4, 1)

  if (period === 'month') {
    return (
      <div ref={ref} className="absolute top-full mt-2 left-1/2 -translate-x-1/2 z-50 rounded-[14px] p-4"
           style={{ background: 'rgba(20,20,20,0.95)', border: '0.5px solid rgba(255,255,255,0.12)',
                    backdropFilter: 'blur(20px)', boxShadow: '0 12px 48px rgba(0,0,0,0.6)', minWidth: 260 }}>
        <div className="flex items-center justify-between mb-4">
          <button onClick={() => setViewYear(y => y - 1)} className="p-1.5 rounded-lg hover:bg-white/[0.07] transition-colors"
                  style={{ color: 'rgba(255,255,255,0.6)' }}><ChevronLeft size={16} /></button>
          <span style={{ fontSize: 15, fontWeight: 700, color: 'rgba(255,255,255,0.85)' }}>{viewYear}</span>
          <button onClick={() => setViewYear(y => y + 1)} className="p-1.5 rounded-lg hover:bg-white/[0.07] transition-colors"
                  style={{ color: viewYear < today.getFullYear() ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.12)' }}
                  disabled={viewYear >= today.getFullYear()}><ChevronRight size={16} /></button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {MONTHS_SHORT.map((m, i) => {
            const d = new Date(viewYear, i, 1)
            const isFuture = d > today
            const isBefore = d < earliest
            const isSelected = viewYear === selected.getFullYear() && i === selected.getMonth()
            const isCurrent = viewYear === today.getFullYear() && i === today.getMonth()
            const disabled = isFuture || isBefore
            return (
              <button key={i} onClick={() => !disabled && handleSelect(d)} disabled={disabled}
                      className="py-2.5 rounded-[8px] transition-all"
                      style={{
                        fontSize: 13, fontWeight: isSelected ? 700 : 500,
                        color: disabled ? 'rgba(255,255,255,0.12)' : isSelected ? '#3A2200' : isCurrent ? 'var(--c-amber-text)' : 'rgba(255,255,255,0.65)',
                        background: isSelected ? 'var(--c-amber-text)' : 'transparent',
                        cursor: disabled ? 'default' : 'pointer',
                        border: isCurrent && !isSelected ? '0.5px solid color-mix(in srgb, var(--c-amber) 40%, transparent)' : '0.5px solid transparent',
                      }}>
                {m}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // Day and week modes share the same month-view calendar
  const dim = daysInMonth(viewYear, viewMonth)
  const firstDow = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7
  const cells = []
  for (let i = 0; i < firstDow; i++) cells.push(null)
  for (let d = 1; d <= dim; d++) cells.push(new Date(viewYear, viewMonth, d))

  const selectedWeekStart = period === 'week' ? startOfWeek(selected) : null
  const todayWeekStart = period === 'week' ? startOfWeek(today) : null

  return (
    <div ref={ref} className="absolute top-full mt-2 left-1/2 -translate-x-1/2 z-50 rounded-[14px] p-4"
         style={{ background: 'rgba(20,20,20,0.95)', border: '0.5px solid rgba(255,255,255,0.12)',
                  backdropFilter: 'blur(20px)', boxShadow: '0 12px 48px rgba(0,0,0,0.6)', minWidth: 290 }}>
      <div className="flex items-center justify-between mb-3">
        <button onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-white/[0.07] transition-colors"
                style={{ color: 'rgba(255,255,255,0.6)' }}><ChevronLeft size={16} /></button>
        <span style={{ fontSize: 14, fontWeight: 700, color: 'rgba(255,255,255,0.85)' }}>
          {MONTHS_SHORT[viewMonth]} {viewYear}
        </span>
        <button onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-white/[0.07] transition-colors"
                style={{ color: canGoForward ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.12)' }}
                disabled={!canGoForward}><ChevronRight size={16} /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {DAYS.map(d => (
          <div key={d} className="text-center py-1" style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.25)' }}>{d}</div>
        ))}
        {cells.map((date, i) => {
          if (!date) return <div key={`e-${i}`} />
          const isFuture = date > today
          const isBefore = date < earliest
          const disabled = isFuture || isBefore

          let isSelected, isCurrent, inSelectedWeek, inCurrentWeek
          if (period === 'week') {
            const ws = startOfWeek(date)
            isSelected = isSameDay(ws, selectedWeekStart)
            isCurrent = isSameDay(ws, todayWeekStart)
            inSelectedWeek = isSelected
            inCurrentWeek = isCurrent && !isSelected
          } else {
            isSelected = isSameDay(date, selected)
            isCurrent = isSameDay(date, today) && !isSelected
          }

          const isWeekEdge = period === 'week' && inSelectedWeek
          const dow = (date.getDay() + 6) % 7
          const isWeekLeft = isWeekEdge && dow === 0
          const isWeekRight = isWeekEdge && (dow === 6 || date.getDate() === dim)

          return (
            <button key={date.getDate()} onClick={() => !disabled && handleSelect(date)} disabled={disabled}
                    className="relative py-1.5 transition-all"
                    style={{
                      fontSize: 13, fontWeight: isSelected && period === 'day' ? 700 : 500,
                      color: disabled ? 'rgba(255,255,255,0.1)'
                        : (isSelected && period === 'day') ? '#3A2200'
                        : inSelectedWeek ? '#3A2200'
                        : isCurrent ? 'var(--c-amber-text)'
                        : 'rgba(255,255,255,0.6)',
                      background: (isSelected && period === 'day') ? 'var(--c-amber-text)'
                        : inSelectedWeek ? 'color-mix(in srgb, var(--c-amber-text) 85%, transparent)'
                        : inCurrentWeek ? 'color-mix(in srgb, var(--c-amber) 10%, transparent)'
                        : 'transparent',
                      borderRadius: period === 'week'
                        ? (isWeekLeft ? '8px 0 0 8px' : isWeekRight ? '0 8px 8px 0' : inSelectedWeek ? 0 : '8px')
                        : '8px',
                      cursor: disabled ? 'default' : 'pointer',
                      border: isCurrent && period === 'day' ? '0.5px solid color-mix(in srgb, var(--c-amber) 45%, transparent)' : 'none',
                    }}>
              {date.getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ── Period Toggle ────────────────────────────────────────────────────────────

export default function HofPeriodToggle({ value, onChange }) {
  return (
    <div className="inline-flex items-center gap-1 p-1 rounded-[14px]"
         style={{ background: 'rgba(255,255,255,0.04)',
                  border: '0.5px solid rgba(255,255,255,0.08)',
                  backdropFilter: 'blur(12px)' }}>
      {HOF_PERIODS.map(p => {
        const active = p.id === value
        return (
          <button key={p.id}
                  onClick={() => onChange(p.id)}
                  className="relative px-4 py-2 rounded-[10px] transition-colors"
                  style={{ fontSize: 16, fontWeight: active ? 700 : 500,
                           color: active ? 'var(--c-amber-text)' : 'rgba(255,255,255,0.45)' }}>
            {active && (
              <motion.div layoutId="hof-period-pill"
                          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                          style={{ position: 'absolute', inset: 0, borderRadius: 10,
                                   background: 'color-mix(in srgb, var(--c-amber) 18%, transparent)',
                                   border: '0.5px solid color-mix(in srgb, var(--c-amber) 40%, transparent)',
                                   boxShadow: '0 0 20px 2px color-mix(in srgb, var(--c-amber) 12%, transparent)' }} />
            )}
            <span style={{ position: 'relative', zIndex: 1 }}>{p.label}</span>
          </button>
        )
      })}
    </div>
  )
}

// ── Period Stepper (with calendar) ───────────────────────────────────────────

export function HofPeriodStepper({ period, ago, historySince, label, canBack, canForward, onBack, onForward, onNow, onJump, backTitle, forwardTitle, nowLabel }) {
  const [calOpen, setCalOpen] = useState(false)
  const toggleCal = useCallback(() => setCalOpen(o => !o), [])

  const arrow = (enabled) => ({
    color: enabled ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.15)',
    cursor: enabled ? 'pointer' : 'default',
  })

  return (
    <div className="relative inline-flex items-center gap-1 p-1 rounded-[14px]"
         style={{ background: 'rgba(255,255,255,0.04)',
                  border: '0.5px solid rgba(255,255,255,0.08)',
                  backdropFilter: 'blur(12px)', zIndex: calOpen ? 60 : undefined }}>
      <button onClick={canBack ? onBack : undefined} disabled={!canBack} title={backTitle} aria-label={backTitle}
              className="flex items-center justify-center w-9 h-9 rounded-[10px] transition-colors enabled:hover:bg-white/[0.07]"
              style={arrow(canBack)}>
        <ChevronLeft size={18} />
      </button>
      <button onClick={toggleCal} title="Open calendar"
              className="flex items-center gap-2 px-2 rounded-[10px] transition-colors hover:bg-white/[0.06]"
              style={{ minWidth: 150, justifyContent: 'center' }}>
        <Calendar size={14} style={{ color: 'color-mix(in srgb, var(--c-amber-text) 60%, transparent)', flexShrink: 0 }} />
        <span className="text-center whitespace-nowrap"
              style={{ fontSize: 16, fontWeight: 700, color: 'var(--c-amber-text)' }}>
          {label}
        </span>
      </button>
      <button onClick={canForward ? onForward : undefined} disabled={!canForward} title={forwardTitle} aria-label={forwardTitle}
              className="flex items-center justify-center w-9 h-9 rounded-[10px] transition-colors enabled:hover:bg-white/[0.07]"
              style={arrow(canForward)}>
        <ChevronRight size={18} />
      </button>
      {canForward && (
        <button onClick={onNow}
                className="px-3 py-2 rounded-[10px] transition-colors hover:bg-white/[0.07]"
                style={{ fontSize: 14, fontWeight: 600, color: 'rgba(255,255,255,0.55)' }}>
          {nowLabel}
        </button>
      )}
      <AnimatePresence>
        {calOpen && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.15 }}>
            <HofCalendar period={period} ago={ago} historySince={historySince}
                         onSelect={onJump} onClose={() => setCalOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
