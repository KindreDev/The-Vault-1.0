/**
 * <HofReportPanel /> — "why she's #N" for one Hall of Fame board.
 *
 * Shown in the creator stats modal when it was opened from a Hall of Fame board.
 * Explains the score instead of just stating it: which parts carried her, where
 * she beat (or lost to) her closest rival, which days the points landed on, and
 * the files and galleries you actually spent that period on.
 */
import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Trophy, Droplets, Waves, Clock, Eye, Images, Play, ArrowUpRight, Sparkles } from 'lucide-react'
import { creatorsApi } from '../../lib/api'
import { useT } from '../../i18n'

const num = (n) => (n ?? 0).toLocaleString()
function fmtDuration(secs) {
  if (!secs || secs < 60) return `${Math.max(0, secs || 0)}s`
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60)
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  return `${m}m`
}

// One entry per part of the score, in the order the backend sends them.
const PARTS = {
  cum:           { label: 'Os',             color: 'var(--c-pink-text)',  fmt: num },
  edges:         { label: 'Edges',          color: '#A89FE8',             fmt: num },
  watch_seconds: { label: 'Watch time',     color: 'var(--c-accent-text)', fmt: fmtDuration },
  sessions:      { label: 'Sessions',       color: 'var(--c-green-text)', fmt: num },
  gallery_views: { label: 'Gallery visits', color: 'var(--c-amber-text)', fmt: num },
  file_views:    { label: 'File views',     color: 'rgba(255,255,255,0.55)', fmt: num },
}

const RANK_COLOR = { 1: '#FFD700', 2: '#D8DEE9', 3: '#E0A060' }

function ScoreBar({ breakdown }) {
  const t = useT()
  const total = breakdown.reduce((s, b) => s + b.points, 0) || 1
  const shown = breakdown.filter(b => b.points > 0)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex w-full overflow-hidden rounded-full" style={{ height: 14 }}>
        {shown.map(b => (
          <div key={b.key} title={`${t(PARTS[b.key].label)}: ${num(b.points)} pts`}
               style={{ width: `${(b.points / total) * 100}%`, background: PARTS[b.key].color }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {shown.map(b => (
          <span key={b.key} className="flex items-center gap-1.5" style={{ fontSize: 16, color: 'rgba(255,255,255,0.6)' }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: PARTS[b.key].color, display: 'inline-block' }} />
            {t(PARTS[b.key].label)} · {Math.round((b.points / total) * 100)}%
          </span>
        ))}
      </div>
    </div>
  )
}

// Her vs the rival, part by part. The point difference column is what actually
// decided the order between the two of them.
function RivalTable({ mine, rival, multipliers }) {
  const t = useT()
  const rows = mine.map((b, i) => ({ ...b, rival: rival.breakdown[i] }))
    .filter(r => r.points > 0 || r.rival.points > 0)
  return (
    <div className="rounded-[10px] overflow-hidden" style={{ border: '0.5px solid rgba(255,255,255,0.07)' }}>
      <div className="grid px-4 py-2" style={{ gridTemplateColumns: '1.3fr 1fr 1fr 1fr', fontSize: 16,
                                               color: 'rgba(255,255,255,0.4)', background: 'rgba(255,255,255,0.03)' }}>
        <span>{t('Part of the score')}</span>
        <span className="text-right">{t('Her')}</span>
        <span className="text-right truncate">{rival.name}</span>
        <span className="text-right">{t('Point difference')}</span>
      </div>
      {rows.map(r => {
        const diff = r.points - r.rival.points
        return (
          <div key={r.key} className="grid px-4 py-2" style={{ gridTemplateColumns: '1.3fr 1fr 1fr 1fr', fontSize: 16,
                                                               borderTop: '0.5px solid rgba(255,255,255,0.05)' }}>
            <span style={{ color: PARTS[r.key].color, fontWeight: 600 }}>{t(PARTS[r.key].label)}</span>
            <span className="text-right" style={{ color: 'rgba(255,255,255,0.85)' }}>{PARTS[r.key].fmt(r.amount)}</span>
            <span className="text-right" style={{ color: 'rgba(255,255,255,0.5)' }}>{PARTS[r.key].fmt(r.rival.amount)}</span>
            <span className="text-right" style={{ fontWeight: 700,
                  color: diff > 0 ? 'var(--c-green-text)' : diff < 0 ? 'var(--c-pink-text)' : 'rgba(255,255,255,0.35)' }}>
              {diff > 0 ? '+' : ''}{num(diff)}
            </span>
          </div>
        )
      })}
      {multipliers && (
        <div className="px-4 py-2" style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)', borderTop: '0.5px solid rgba(255,255,255,0.05)' }}>
          {t('Points before the attention multiplier: her ×{mine}, {name} ×{theirs}.',
             { mine: multipliers.mine, name: rival.name, theirs: multipliers.theirs })}
        </div>
      )}
    </div>
  )
}

function DayBars({ days }) {
  const t = useT()
  if (days.length < 2) return null
  const max = Math.max(...days.map(d => d.points), 1)
  const best = days.reduce((a, b) => (b.points > a.points ? b : a), days[0])
  const total = days.reduce((s, d) => s + d.points, 0) || 1
  const fmtDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-1" style={{ height: 64 }}>
        {days.map(d => (
          <div key={d.date} title={`${fmtDay(d.date)}: ${num(d.points)} pts`}
               style={{ flex: 1, height: Math.max(3, Math.round((d.points / max) * 64)), borderRadius: 3,
                        background: d.date === best.date ? 'var(--c-amber-text)' : 'color-mix(in srgb, var(--c-accent) 60%, transparent)' }} />
        ))}
      </div>
      <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.5)' }}>
        {t('Active on {count} days. Biggest day: {day} with {points} pts ({pct}% of her points).', {
          count: days.length, day: fmtDay(best.date), points: num(best.points),
          pct: Math.round((best.points / total) * 100),
        })}
      </div>
    </div>
  )
}

function FileTile({ f, onClick }) {
  const t = useT()
  return (
    <button onClick={onClick} className="group relative rounded-[10px] overflow-hidden text-left cursor-pointer"
            style={{ background: '#111', border: '0.5px solid rgba(255,255,255,0.08)' }}>
      <div className="relative" style={{ aspectRatio: '3 / 4' }}>
        <img src={`/api/images/${f.id}/thumb`} alt="" loading="lazy"
             className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: 'top center' }}
             onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
        {f.is_video && (
          <div className="absolute top-2 left-2 rounded-full p-1.5" style={{ background: 'rgba(0,0,0,0.6)' }}>
            <Play size={14} style={{ color: '#fff' }} />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 px-2.5 py-2 flex flex-wrap gap-x-3 gap-y-0.5"
             style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.92), rgba(0,0,0,0.5) 70%, transparent)', fontSize: 16 }}>
          {f.cum > 0 && <span className="flex items-center gap-1" style={{ color: 'var(--c-pink-text)', fontWeight: 700 }}><Droplets size={14} />{num(f.cum)}</span>}
          {f.edges > 0 && <span className="flex items-center gap-1" style={{ color: '#A89FE8', fontWeight: 700 }}><Waves size={14} />{num(f.edges)}</span>}
          {f.seconds > 0 && <span className="flex items-center gap-1" style={{ color: 'rgba(255,255,255,0.85)' }}><Clock size={14} />{fmtDuration(f.seconds)}</span>}
          {f.views > 0 && <span className="flex items-center gap-1" style={{ color: 'rgba(255,255,255,0.6)' }}><Eye size={14} />{num(f.views)}</span>}
        </div>
        <ArrowUpRight size={16} className="absolute top-2 right-2 opacity-0 group-hover:opacity-80 transition-opacity" style={{ color: '#fff' }} />
      </div>
      <div className="px-2.5 py-1.5 truncate" style={{ fontSize: 16, color: 'rgba(255,255,255,0.45)' }} title={f.filename}>
        {num(f.points)} {t('pts')}
      </div>
    </button>
  )
}

function GalleryRow({ g, onClick }) {
  const t = useT()
  const bits = [
    g.cum > 0 && t('{n} Os', { n: num(g.cum) }),
    g.edges > 0 && t('{n} edges', { n: num(g.edges) }),
    g.seconds > 0 && fmtDuration(g.seconds),
    g.sessions > 0 && t('{n} sessions', { n: num(g.sessions) }),
    g.views > 0 && t('{n} visits', { n: num(g.views) }),
  ].filter(Boolean)
  return (
    <button onClick={onClick}
            className="group flex items-center gap-3 rounded-[10px] p-2.5 text-left w-full cursor-pointer transition-colors hover:bg-white/5"
            style={{ background: 'rgba(255,255,255,0.03)', border: '0.5px solid rgba(255,255,255,0.07)' }}>
      <div className="w-14 h-14 rounded-[8px] overflow-hidden flex-shrink-0" style={{ background: '#111' }}>
        {g.cover_thumb
          ? <img src={g.cover_thumb} alt="" className="w-full h-full object-cover" style={{ objectPosition: 'top center' }}
                 onError={e => { e.currentTarget.style.display = 'none' }} />
          : <div className="w-full h-full flex items-center justify-center opacity-20"><Images size={20} /></div>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate" style={{ fontSize: 16, color: 'rgba(255,255,255,0.85)', fontWeight: 600 }}>{g.name}</div>
        <div className="truncate" style={{ fontSize: 16, color: 'rgba(255,255,255,0.45)' }}>{bits.join(' · ')}</div>
      </div>
      <div style={{ fontSize: 16, color: 'var(--c-amber-text)', fontWeight: 700 }}>{num(g.points)} {t('pts')}</div>
    </button>
  )
}

function Heading({ children }) {
  return <div className="mb-3" style={{ fontSize: 16, fontWeight: 700, color: 'rgba(255,255,255,0.7)' }}>{children}</div>
}

export default function HofReportPanel({ creatorId, name, period, ago = 0, periodLabel, onOpenImage, onOpenGallery }) {
  const t = useT()
  const { data: r, isLoading, isError } = useQuery({
    queryKey: ['creator-hof-report', creatorId, period, ago],
    queryFn: () => creatorsApi.hofReport(creatorId, period, ago).then(res => res.data),
    enabled: !!creatorId && !!period,
    staleTime: ago > 0 || period === 'all' ? 5 * 60_000 : 30_000,
  })

  const shell = (children) => (
    <section className="rounded-[14px] p-6 mb-6"
             style={{ background: 'color-mix(in srgb, var(--c-amber) 5%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 28%, transparent)' }}>
      {children}
    </section>
  )

  if (isLoading) {
    return shell(
      <div className="flex items-center gap-3" style={{ fontSize: 16, color: 'rgba(255,255,255,0.45)' }}>
        <Sparkles size={18} className="animate-pulse" style={{ color: 'var(--c-amber-text)' }} />
        {t('Working out why she ranks where she does…')}
      </div>,
    )
  }
  if (isError || !r?.ranked) {
    return isError ? shell(<div style={{ fontSize: 16, color: 'rgba(255,255,255,0.45)' }}>{t("Couldn't load the Hall of Fame report.")}</div>) : null
  }

  const rankColor = RANK_COLOR[r.rank] || 'var(--c-amber-text)'
  const won = r.rank === 1
  const lead = r.breakdown.reduce((a, b) => (b.points > a.points ? b : a), r.breakdown[0])
  const totalPts = r.breakdown.reduce((s, b) => s + b.points, 0) || 1
  // The part where she gained the most points on the rival — the real reason
  // she finished above (or the closest she came to catching) them.
  let decider = null
  if (r.rival) {
    const diffs = r.breakdown.map((b, i) => ({ key: b.key, diff: b.points - r.rival.breakdown[i].points }))
    decider = won ? diffs.reduce((a, b) => (b.diff > a.diff ? b : a), diffs[0])
                  : diffs.reduce((a, b) => (b.diff < a.diff ? b : a), diffs[0])
  }
  const multipliers = r.rival && (r.engagement_factor !== 1 || r.rival.engagement_factor !== 1)
    ? { mine: r.engagement_factor, theirs: r.rival.engagement_factor } : null

  return shell(
    <>
      <div className="flex items-center gap-3 mb-5">
        <div className="flex items-center justify-center w-10 h-10 rounded-[10px]"
             style={{ background: `color-mix(in srgb, ${rankColor} 16%, transparent)`, border: `0.5px solid color-mix(in srgb, ${rankColor} 45%, transparent)` }}>
          <Trophy size={20} style={{ color: rankColor }} />
        </div>
        <div>
          <div className="text-[20px] font-bold" style={{ color: 'rgba(255,255,255,0.94)' }}>
            {t('Why {name} is #{rank}', { name, rank: r.rank })}
            <span className="ml-2 font-semibold" style={{ color: 'var(--c-amber-text)' }}>{periodLabel}</span>
          </div>
          <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.5)' }}>
            {num(r.score)} {t('points')} · {t('#{rank} of {count} creators on this board', { rank: r.rank, count: num(r.total_ranked) })}
          </div>
        </div>
      </div>

      {/* The verdict in one plain sentence before any numbers. */}
      <div className="rounded-[10px] px-4 py-3 mb-5" style={{ background: 'rgba(0,0,0,0.25)', border: '0.5px solid rgba(255,255,255,0.06)', fontSize: 16, lineHeight: 1.55, color: 'rgba(255,255,255,0.75)' }}>
        {t('{pct}% of her points came from {part} ({amount}).', {
          pct: Math.round((lead.points / totalPts) * 100), part: t(PARTS[lead.key].label).toLowerCase(),
          amount: PARTS[lead.key].fmt(lead.amount),
        })}{' '}
        {r.rival && won && (
          <>{t('She finished {gap} points ahead of {rival}, and the biggest difference was {part} (+{diff} pts).', {
            gap: num(r.gap), rival: r.rival.name, part: t(PARTS[decider.key].label).toLowerCase(), diff: num(decider.diff),
          })}</>
        )}
        {r.rival && !won && (
          <>{t('She finished {gap} points behind {rival} (#{rivalRank}), and the biggest shortfall was {part} ({diff} pts).', {
            gap: num(r.gap), rival: r.rival.name, rivalRank: r.rival.rank,
            part: t(PARTS[decider.key].label).toLowerCase(), diff: num(decider.diff),
          })}</>
        )}
        {!r.rival && t('Nobody else scored on this board.')}
      </div>

      <div className="grid gap-6 mb-6" style={{ gridTemplateColumns: r.by_day?.length > 1 ? 'minmax(0,1.2fr) minmax(0,1fr)' : '1fr' }}>
        <div>
          <Heading>{t('Where her points came from')}</Heading>
          <ScoreBar breakdown={r.breakdown} />
        </div>
        {r.by_day?.length > 1 && (
          <div>
            <Heading>{t('Points per day')}</Heading>
            <DayBars days={r.by_day} />
          </div>
        )}
      </div>

      {r.rival && (
        <div className="mb-6">
          <Heading>{won ? t('Her vs the runner-up') : t('Her vs the creator one place above')}</Heading>
          <RivalTable mine={r.breakdown} rival={r.rival} multipliers={multipliers} />
        </div>
      )}

      {r.top_files?.length > 0 && (
        <div className="mb-6">
          <Heading>{t('What you gooned to')}</Heading>
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>
            {r.top_files.map(f => <FileTile key={f.id} f={f} onClick={() => onOpenImage?.(f)} />)}
          </div>
        </div>
      )}

      {r.top_galleries?.length > 0 && (
        <div>
          <Heading>{t('Her galleries that earned it')}</Heading>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
            {r.top_galleries.map(g => <GalleryRow key={g.id} g={g} onClick={() => onOpenGallery?.(g)} />)}
          </div>
        </div>
      )}
    </>,
  )
}
