import HoverVideoPreview from '../components/HoverVideoPreview'
import { useVaultStore } from '../store/vault'
import { LocalizedText, useT } from '../i18n'
import React, { useState, useCallback, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trophy, Droplets, Images, Eye, Crown, Play, Film, Clock, TrendingUp, ArrowUp, ArrowDown, ChevronDown, X } from 'lucide-react'
import { galleriesApi, creatorsApi, systemApi } from '../lib/api'
import HofPeriodToggle, { HofPeriodStepper, HOF_PERIODS, loadHofPeriod, saveHofPeriod } from '../components/HofPeriodToggle'
import CreatorCollageBackground, { collageQuery } from '../components/CreatorCollageBackground'
import CreatorStatsModal from '../components/CreatorStatsModal'
import HofFullListModal from '../components/HofFullListModal'
import GalleryStatsModal from '../components/stats/GalleryStatsModal'
import MediaStatsModal from '../components/stats/MediaStatsModal'
import { creatorTypeColors, RARITY_COLORS } from '../lib/entityColors'

import ModalLayer from '../components/ModalLayer'
import TagRankingSection from '../components/hof/TagRankingSection'
import SubscriptionPeriodHof from '../components/hof/SubscriptionPeriodHof'
import FavoriteTagHofs from '../components/hof/FavoriteTagHofs'
import VideoDurationBadge from '../components/VideoDurationBadge'
// ── Color maps ────────────────────────────────────────────────────────────────
const TYPE_COLORS = creatorTypeColors(25)


const RARITY_LABELS = {
  common:    'Snapshot',
  uncommon:  'Album · 500+',
  rare:      'Big Portfolio · 2.5K+',
  epic:      'Library · 6K+',
  legendary: 'Grand Collection · 15K+',
}

const PODIUM_META = [
  { rank: 2, label: 'Silver', color: '#B8C4CC', height: 442, scale: 1 },
  { rank: 1, label: 'Gold',   color: 'var(--c-amber-text)', height: 572, scale: 1.04 },
  { rank: 3, label: 'Bronze', color: 'var(--c-amber)', height: 390, scale: 1 },
]

// Cache-busting avatar URL — avatar_path stores a UUID filename that changes on each upload
function creatorAvatarUrl(creator, size = 480) {
  if (!creator.avatar_path) return null
  const bust = encodeURIComponent(creator.avatar_path.split(/[\\/]/).pop() || '')
  return `/api/creators/${creator.id}/avatar-thumb?size=${size}&v=${bust}`
}

// Local-calendar [start, end) of the period `ago` steps back (0 = the live one)
// — mirrors activity.period_bounds() on the backend so the labels, the partial
// warning and the history limit agree with what was actually scored.
function periodWindowLocal(period, ago = 0) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  if (period === 'day') {
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago)
    return [s, new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1)]
  }
  if (period === 'week') {                       // Monday
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7 - 7 * ago)
    return [s, new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7)]
  }
  if (period === 'month') {
    return [new Date(d.getFullYear(), d.getMonth() - ago, 1), new Date(d.getFullYear(), d.getMonth() - ago + 1, 1)]
  }
  return [null, null]
}

// The backend sends naive UTC; make sure the browser reads it as UTC.
function parseUtc(value) {
  if (!value) return null
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
}

// A window that opened before engagement logging existed can only ever show
// part of itself. Say so, rather than passing four days off as a whole month.
function partialWindowNote(period, trackingSince, ago, locale) {
  const [start] = periodWindowLocal(period, ago)
  if (!start) return null
  // No events recorded yet means tracking effectively begins now — which is the
  // state where this warning matters most, so it must not be the silent case.
  const since = parseUtc(trackingSince) ?? new Date()
  if (since <= start) return null
  return since.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}

// Names a finished period the way you'd say it: "Yesterday", "Last week",
// "October 2026", "Tue, Oct 28". The exact dates go in the subtitle.
function pastPeriodLabel(period, ago, t, locale) {
  const [start] = periodWindowLocal(period, ago)
  if (!start) return ''
  const thisYear = start.getFullYear() === new Date().getFullYear()
  if (period === 'day') {
    if (ago === 1) return t('Yesterday')
    return start.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }) })
  }
  if (period === 'week') {
    if (ago === 1) return t('Last week')
    return t('Week of {date}', { date: start.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }) }) })
  }
  return start.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
}

// "Oct 27 – Nov 2, 2026" for a week, the full date for a day, the month for a month.
function pastPeriodRange(period, ago, locale) {
  const [start, end] = periodWindowLocal(period, ago)
  if (!start) return ''
  if (period === 'day') return start.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  if (period === 'month') return start.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)
  const a = start.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  const b = last.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })
  return `${a} – ${b}`
}

const PERIOD_SUBTITLE = {
  day:   'Who you actually spent today with — resets at midnight',
  week:  'This week so far — resets Monday',
  month: 'This month so far — resets on the 1st',
  all:   'Your most visited content — ranked by views, cum count shown alongside',
}

const PERIOD_EMPTY = {
  day:   'Nothing logged today yet. Open a gallery, and today\'s board starts filling.',
  week:  'Nothing logged this week yet.',
  month: 'Nothing logged this month yet.',
  all:   'Browse your collection to start building this list.',
}

// ── Shared stat row ───────────────────────────────────────────────────────────
// Shows the raw signals that actually drive Hall of Fame ranking (see _score in
// creators.py) — views/cum alone don't explain a creator's rank, watch time and
// session count are weighted far more heavily, so surface watch time here too.
function StatRow({ views, cum, viewSeconds, dwell, engagement, size = 12 }) {
  const t = useT()
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="flex items-center gap-1" style={{ fontSize: size, color: 'rgba(255,255,255,0.45)' }}
            title={t("Total views — every gallery open plus every photo and video viewed")}>
        <Eye size={size - 2} /> {(views ?? 0).toLocaleString()}
      </span>
      {(cum ?? 0) > 0 && (
        <span className="flex items-center gap-1" style={{ fontSize: size, color: 'var(--c-pink)' }}>
          <Droplets size={size - 2} /> {cum.toLocaleString()}
        </span>
      )}
      {(viewSeconds ?? 0) > 0 && (
        <span className="flex items-center gap-1" style={{ fontSize: size, color: 'var(--c-accent-text)' }} title={t("Time spent viewing — a major factor in Hall of Fame ranking")}>
          <Clock size={size - 2} /> {formatViewTimeFull(viewSeconds)}
        </span>
      )}
      {(dwell ?? 0) > 0 && (
        <span className="flex items-center gap-1" style={{ fontSize: size, color: 'var(--c-green-text)' }}
              title={`You linger ${dwell}s on each of her photos — attention per photo scales her ranking${engagement ? ` (×${engagement})` : ''}`}>
          <TrendingUp size={size - 2} /> {dwell}<LocalizedText text={"s"} after={" "} /></span>
      )}
    </div>
  )
}

// ── Rank movement chip ────────────────────────────────────────────────────────
// League-table style: green up / red down with the number of places moved.
// A movement stays on screen until the next one, so it reads as "change since
// this last moved" rather than blinking away on the next page load.
// Used by creators, galleries and individual files alike, so the wording stays
// neutral rather than saying "her".
function RankChange({ change, size = 12 }) {
  if (!change) return null
  const up = change > 0
  const color = up ? 'var(--c-green)' : 'var(--c-pink)'
  const Icon  = up ? ArrowUp : ArrowDown
  return (
    <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full flex-shrink-0"
          title={`${up ? 'Climbed' : 'Dropped'} ${Math.abs(change)} place${Math.abs(change) === 1 ? '' : 's'} since it last moved`}
          style={{ fontSize: size, fontWeight: 700, color, background: `${color}1F`, border: `0.5px solid ${color}55` }}>
      <Icon size={size} /> {Math.abs(change)}
    </span>
  )
}

// ── "Know more" button ────────────────────────────────────────────────────────
// Each section shows only its top entries; this opens the rest as a full list.
function KnowMoreButton({ onClick, label }) {
  return (
    <div className="flex justify-center mt-8">
      <button onClick={onClick}
              className="flex items-center gap-2 px-5 py-3 rounded-[10px] cursor-pointer transition-all hover:bg-white/[0.08]"
              style={{ fontSize: 17, color: 'rgba(255,255,255,0.6)',
                       background: 'rgba(255,255,255,0.04)',
                       border: '0.5px solid rgba(255,255,255,0.12)' }}>
        {label} <ChevronDown size={16} />
      </button>
    </div>
  )
}

// ── Tier divider ──────────────────────────────────────────────────────────────
function TierLabel({ label, color = 'rgba(255,255,255,0.15)' }) {
  return (
    <div className="flex items-center gap-3 mt-8 mb-4">
      <div className="h-px flex-1" style={{ background: color }} />
      <span className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color }}>{label}</span>
      <div className="h-px flex-1" style={{ background: color }} />
    </div>
  )
}

// ── Rarity pill ───────────────────────────────────────────────────────────────
function RarityPill({ rarity }) {
  if (!rarity || rarity === 'common') return null
  const rc = RARITY_COLORS[rarity] || RARITY_COLORS.common
  const label = RARITY_LABELS[rarity] || rarity
  return (
    <span className="text-[16px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full flex-shrink-0"
          style={{ background: `${rc}22`, color: rc, border: `0.5px solid ${rc}66` }}>
      {label}
    </span>
  )
}

// ── Premium podium rank badge ─────────────────────────────────────────────────
// #1 gold shimmer + heavy glow, #2 silver + moderate glow, #3 bronze + light glow
const PODIUM_BADGE_STYLES = {
  1: {
    gradient:    'linear-gradient(145deg, #FFF4A0 0%, var(--c-amber-text) 30%, #D48A10 60%, #FFE580 85%, var(--c-amber-text) 100%)',
    shadow:      '0 0 0 2.5px color-mix(in srgb, var(--c-amber) 56%, transparent), 0 0 20px 6px color-mix(in srgb, var(--c-amber) 35%, transparent), 0 0 48px 18px color-mix(in srgb, var(--c-amber) 19%, transparent)',
    color:       '#3A2200',
    size: 58, fontSize: 24,
    // Bright, fast sweep — very premium
    shineColor:  'rgba(255,255,255,0.55)',
    shineDur:    '2.2s',
  },
  2: {
    gradient:    'linear-gradient(145deg, #F4F8FA 0%, #C8D8E8 30%, #8AAABF 60%, #E8F2F8 85%, #B8C4CC 100%)',
    shadow:      '0 0 0 1.5px #B8C4CC70, 0 0 14px 4px #B8C4CC40',
    color:       '#0E1E2A',
    size: 58, fontSize: 24,
    // Softer, slower sweep
    shineColor:  'rgba(255,255,255,0.32)',
    shineDur:    '3.8s',
  },
  3: {
    gradient:    'linear-gradient(145deg, #E8A85A 0%, var(--c-amber) 30%, #7A4A10 60%, #D08A40 85%, var(--c-amber) 100%)',
    shadow:      '0 0 0 1px color-mix(in srgb, var(--c-amber) 31%, transparent), 0 0 8px 2px color-mix(in srgb, var(--c-amber) 16%, transparent)',
    color:       '#FFF4E8',
    size: 58, fontSize: 24,
    // Very subtle, slow sweep
    shineColor:  'rgba(255,255,255,0.18)',
    shineDur:    '5.5s',
  },
}

function PodiumBadge({ rank }) {
  const b = PODIUM_BADGE_STYLES[rank]
  if (!b) return null
  // Gold uses Tailwind class (forces keyframe into CSS output); silver/bronze reference same keyframe via inline style
  const shineClass = rank === 1 ? 'animate-badge-shine' : ''
  const shineStyle = rank !== 1 ? { animation: `badge-shine ${b.shineDur} ease-in-out infinite` } : {}
  return (
    <div style={{
      position: 'relative', overflow: 'hidden',
      width: b.size, height: b.size, borderRadius: '50%',
      background: b.gradient, boxShadow: b.shadow,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: b.fontSize, fontWeight: 900, color: b.color,
      flexShrink: 0, letterSpacing: '-0.02em',
    }}>
      {rank}
      {/* Animated shine sweep — clipped to circle by overflow:hidden */}
      <div className={shineClass}
           style={{
             position: 'absolute', top: 0, bottom: 0, width: '35%',
             background: `linear-gradient(90deg, transparent, ${b.shineColor}, transparent)`,
             pointerEvents: 'none',
             ...shineStyle,
           }} />
    </div>
  )
}

function formatViewTime(secs) {
  if (!secs || secs < 60) return null
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

// Always returns a string — shows seconds for small values
function formatViewTimeFull(secs) {
  if (!secs || secs <= 0) return '0s'
  if (secs < 60) return `${secs}s`
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

// ── Rank badge for media/gallery cards ────────────────────────────────────────
const RANK_BADGE_STYLES = {
  1: { bg: 'linear-gradient(145deg, #FFF4A0, var(--c-amber-text), #D48A10)', color: '#3A2200', border: 'none', size: 30, fs: 13 },
  2: { bg: 'linear-gradient(145deg, #F4F8FA, #C8D8E8, #8AAABF)',  color: '#0E1E2A', border: 'none', size: 30, fs: 13 },
  3: { bg: 'linear-gradient(145deg, #E8A85A, var(--c-amber), #7A4A10)',  color: '#FFF4E8', border: 'none', size: 30, fs: 13 },
}

function RankBadge({ rank }) {
  const s = RANK_BADGE_STYLES[rank] ?? {
    bg: 'rgba(0,0,0,0.75)', color: 'rgba(255,255,255,0.65)',
    border: '0.5px solid rgba(255,255,255,0.18)', size: 22, fs: 10,
  }
  return (
    <div style={{
      width: s.size, height: s.size, borderRadius: '50%',
      background: s.bg, color: s.color, border: s.border,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: s.fs, fontWeight: 800, flexShrink: 0,
    }}>
      {rank}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// CREATOR SECTION
// ══════════════════════════════════════════════════════════════════════════════

// How many Hall of Fame periods she has ever won. Shown wherever a creator is
// ranked, because a title held is a different fact from a position held today.
function CrownCount({ n }) {
  if (!n) return null
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full"
          style={{ background: 'color-mix(in srgb, var(--c-amber) 14%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 38%, transparent)' }}
          title={`${n} Hall of Fame crown${n === 1 ? '' : 's'} won`}>
      <Crown size={12} style={{ color: 'var(--c-amber-text)' }} />
      <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--c-amber-text)', lineHeight: 1 }}>{n}</span>
    </span>
  )
}

function CreatorHero({ creator, onClick, heroLabel }) {
  const [imgFailed, setImgFailed] = useState(false)
  const tc  = TYPE_COLORS[creator.creator_type] || TYPE_COLORS.custom
  const rc  = RARITY_COLORS[creator.card_rarity] || RARITY_COLORS.common
  // #1 is the biggest, most prominent portrait — give it near-full resolution so
  // it never looks pixelated. It's a single image, so the cost is negligible.
  const url = creatorAvatarUrl(creator, 1600)
  const initials = creator.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()

  return (
    <div onClick={onClick}
         className="relative overflow-hidden rounded-[16px] cursor-pointer group"
         style={{ height: 460, boxShadow: `0 0 60px 12px ${rc}28` }}>

      {/* Blurred bg — face anchored to top */}
      {url && !imgFailed
        ? <img src={url} alt="" onError={() => setImgFailed(true)}
               style={{ position: 'absolute', inset: 0, width: '100%', height: '100%',
                        objectFit: 'cover', objectPosition: 'top center',
                        filter: 'blur(22px)', transform: 'scale(1.12)', opacity: 0.45 }} />
        : <div style={{ position: 'absolute', inset: 0, background: tc.bg }} />
      }

      {/* Gradient overlays */}
      <div style={{ position: 'absolute', inset: 0,
                    background: 'linear-gradient(to right, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.55) 50%, rgba(0,0,0,0.1) 100%)' }} />
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 100,
                    background: 'linear-gradient(to top, rgba(14,14,14,0.9), transparent)' }} />

      {/* Decorative "#1" fills the right void */}
      <div style={{
        position: 'absolute', right: 40, top: '50%', transform: 'translateY(-50%)',
        fontSize: 240, fontWeight: 900, lineHeight: 1,
        color: rc, opacity: 0.07, userSelect: 'none', letterSpacing: '-0.05em',
      }}>
        #1
      </div>
      {/* Crown watermark */}
      <div style={{ position: 'absolute', top: 24, right: 28, opacity: 0.11 }}>
        <Crown size={88} style={{ color: 'var(--c-amber-text)' }} />
      </div>

      {/* Content */}
      <div className="relative h-full flex items-center gap-10 px-10">

        {/* Portrait — tall, face anchored to top so heads are never clipped */}
        <div className="flex-shrink-0 rounded-[14px] overflow-hidden group-hover:scale-[1.02] transition-transform duration-300"
             style={{ width: 230, height: 400,
                      border: `1.5px solid ${rc}99`,
                      boxShadow: `0 0 30px 6px ${rc}44` }}>
          {url && !imgFailed
            ? <img src={url} alt={creator.name} onError={() => setImgFailed(true)}
                   style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }} />
            : <div style={{ width: '100%', height: '100%', background: tc.bg,
                            display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ fontSize: 72, fontWeight: 700, color: tc.text, opacity: 0.7 }}>{initials}</span>
              </div>
          }
        </div>

        {/* Text block */}
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Crown size={16} style={{ color: 'var(--c-amber-text)' }} />
            <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase',
                           letterSpacing: '0.14em', color: 'var(--c-amber-text)' }}>{heroLabel ?? <LocalizedText text={"#1 · Most Visited Creator"} before={" "} after={" "} />}</span>
            <RankChange change={creator.rank_change} size={13} />
            <CrownCount n={creator.crown_count} />
          </div>
          <h2 style={{ fontSize: 52, fontWeight: 800, color: 'rgba(255,255,255,0.95)',
                       lineHeight: 1.05, textShadow: '0 2px 20px rgba(0,0,0,0.6)' }}>
            {creator.name}
          </h2>
          <div className="flex items-center gap-3">
            <RarityPill rarity={creator.card_rarity} />
            <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.3)', textTransform: 'capitalize' }}>
              {creator.creator_type}
            </span>
          </div>
          <StatRow views={creator.total_views} cum={creator.total_cum} dwell={creator.avg_dwell_seconds} engagement={creator.engagement_factor} size={15} />
          {(creator.total_view_seconds ?? 0) > 0 ? (
            <div className="flex flex-col gap-1 mt-2"
                 style={{ background: 'color-mix(in srgb, var(--c-accent) 8%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 20%, transparent)',
                          borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase',
                            letterSpacing: '0.1em', color: 'color-mix(in srgb, var(--c-accent) 60%, transparent)' }}><LocalizedText text={"Time spent with"} before={" "} after={" "} />{creator.name}
              </div>
              <div className="flex items-center gap-2">
                <Clock size={14} style={{ color: 'var(--c-accent-text)' }} />
                <span style={{ fontSize: 22, fontWeight: 700, color: 'var(--c-accent-text)' }}>
                  {formatViewTimeFull(creator.total_view_seconds)}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 mt-1"
                 style={{ fontSize: 12, color: 'rgba(255,255,255,0.2)' }}>
              <Clock size={11} />
              <span><LocalizedText text={"No viewing time tracked yet"} /></span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function PodiumCard({ creator, rank, meta, onClick }) {
  const [imgFailed, setImgFailed] = useState(false)
  const tc  = TYPE_COLORS[creator.creator_type] || TYPE_COLORS.custom
  const url = creatorAvatarUrl(creator, 640)
  const initials = creator.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()

  return (
    <div onClick={onClick} className="flex flex-col cursor-pointer group"
         style={{ transform: `scale(${meta.scale})`, transformOrigin: 'bottom center' }}>

      {/* Premium rank badge */}
      <div className="flex items-center justify-center mb-3">
        <PodiumBadge rank={rank} />
      </div>

      {/* Card */}
      <div className="rounded-[12px] overflow-hidden"
           style={{ background: 'rgba(255,255,255,0.04)',
                    border: `0.5px solid ${meta.color}66`,
                    boxShadow: `0 0 32px 6px ${meta.color}1A` }}>
        <div className="overflow-hidden flex items-center justify-center"
             style={{ height: meta.height, background: url && !imgFailed ? '#111' : tc.bg }}>
          {url && !imgFailed
            ? <img src={url} alt={creator.name} onError={() => setImgFailed(true)}
                   className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                   style={{ objectPosition: 'top center' }} />
            : <span style={{ fontSize: 64, fontWeight: 700, color: tc.text, opacity: 0.6, userSelect: 'none' }}>
                {initials}
              </span>
          }
        </div>
        <div className="p-3" style={{ borderTop: `0.5px solid ${meta.color}33` }}>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[14px] font-semibold text-[rgba(255,255,255,0.85)] truncate flex-1">
              {creator.name}
            </span>
            <RarityPill rarity={creator.card_rarity} />
            <RankChange change={creator.rank_change} />
            <CrownCount n={creator.crown_count} />
          </div>
          <StatRow views={creator.total_views} cum={creator.total_cum} viewSeconds={creator.total_view_seconds} dwell={creator.avg_dwell_seconds} engagement={creator.engagement_factor} />
        </div>
      </div>

      {/* Podium base */}
      <div className="mt-2 mx-2 rounded-[4px]"
           style={{ height: rank === 1 ? 28 : rank === 2 ? 20 : 12,
                    background: `linear-gradient(to bottom, ${meta.color}33, ${meta.color}11)`,
                    border: `0.5px solid ${meta.color}44` }} />
    </div>
  )
}

function CreatorGridCard({ creator, rank, onClick }) {
  const [imgFailed, setImgFailed] = useState(false)
  const tc  = TYPE_COLORS[creator.creator_type] || TYPE_COLORS.custom
  const rc  = RARITY_COLORS[creator.card_rarity] || RARITY_COLORS.common
  const url = creatorAvatarUrl(creator, 360)
  const initials = creator.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()

  return (
    <div onClick={onClick}
         className="rounded-[10px] overflow-hidden cursor-pointer group transition-shadow duration-300"
         style={{ background: 'rgba(255,255,255,0.03)',
                  border: `0.5px solid ${rc}44`,
                  boxShadow: `0 0 18px 2px ${rc}15` }}>
      <div className="relative overflow-hidden flex items-center justify-center"
           style={{ height: 200, background: url && !imgFailed ? '#111' : tc.bg }}>
        {url && !imgFailed
          ? <img src={url} alt={creator.name} onError={() => setImgFailed(true)}
                 className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                 style={{ objectPosition: 'top center' }} />
          : <span style={{ fontSize: 52, fontWeight: 700, color: tc.text, opacity: 0.5, userSelect: 'none' }}>
              {initials}
            </span>
        }
        <div className="absolute top-2 left-2 z-[3]">
          <RankBadge rank={rank} />
        </div>
      </div>
      <div className="p-2.5">
        {/* Name on its own row so a long rarity label can never cover it */}
        <div className="text-[13px] font-medium text-[rgba(255,255,255,0.75)] truncate mb-1">{creator.name}</div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <StatRow views={creator.total_views} cum={creator.total_cum} viewSeconds={creator.total_view_seconds} dwell={creator.avg_dwell_seconds} engagement={creator.engagement_factor} />
          <div className="flex items-center gap-1.5">
            <CrownCount n={creator.crown_count} />
            <RankChange change={creator.rank_change} />
            <RarityPill rarity={creator.card_rarity} />
          </div>
        </div>
      </div>
    </div>
  )
}

function CreatorSection({ creators, onCreatorClick, onKnowMore, heroLabel }) {
  const t = useT()
  if (!creators || creators.length === 0) return null
  const top3 = creators.slice(0, 3)
  const rest = creators.slice(3)

  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)' }}>
          <Trophy size={17} style={{ color: 'var(--c-amber-text)' }} />
        </div>
        <div>
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]"><LocalizedText text={"Creator Hall of Fame"} /></div>
          <div className="text-[12px] text-[rgba(255,255,255,0.3)]"><LocalizedText text={"Ranked by overall engagement — views, orgasms, watch time, and logged sessions combined. All of that is shown beneath each entry, along with assigned rarity."} before={" "} after={" "} /></div>
        </div>
      </div>

      <CreatorHero creator={top3[0]} heroLabel={heroLabel} onClick={() => onCreatorClick(top3[0].id)} />

      {top3.length > 1 && (
        <div className="grid gap-6 mt-4"
             style={{ gridTemplateColumns: top3.length >= 3 ? '1fr 1.15fr 1fr' : '1fr 1.15fr', alignItems: 'end' }}>
          {[top3[1], top3[0], top3[2]].map((c, i) => {
            if (!c) return null
            const rankMap = [2, 1, 3]
            const meta = PODIUM_META.find(m => m.rank === rankMap[i])
            return (
              <PodiumCard key={c.id} creator={c} rank={rankMap[i]} meta={meta}
                          onClick={() => onCreatorClick(c.id)} />
            )
          })}
        </div>
      )}

      {rest.length > 0 && (
        <>
          <TierLabel label={t("Honourable Mentions")} color="color-mix(in srgb, var(--c-amber) 35%, transparent)" />
          <div className="grid gap-3 grid-stagger" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
            {rest.map((c, i) => (
              <CreatorGridCard key={c.id} creator={c} rank={i + 4}
                               onClick={() => onCreatorClick(c.id)} />
            ))}
          </div>
        </>
      )}
      {onKnowMore && <KnowMoreButton onClick={onKnowMore} label={t("See all creators")} />}
    </section>
  )
}

function FullPageHofState({ loading, onRetry, t }) {
  return (
    <ModalLayer><div className="fixed inset-0 z-[9999] flex items-center justify-center px-6"
         style={{ background: 'var(--c-bg, #0e0e0e)' }}>
      <div className="flex flex-col items-center gap-6 text-center" role={loading ? 'status' : 'alert'} aria-live="polite">
        <div className="flex h-16 w-16 items-center justify-center rounded-[18px]"
             style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)',
                      border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)',
                      boxShadow: '0 0 32px 4px color-mix(in srgb, var(--c-amber) 12%, transparent)' }}>
          <Trophy size={30} style={{ color: 'var(--c-amber-text)' }} />
        </div>
        {loading ? (
          <div className="flex flex-col items-center gap-4">
            <div className="h-9 w-9 animate-spin rounded-full border-2"
                 style={{ borderColor: 'rgba(255,255,255,0.14)', borderTopColor: 'var(--c-amber-text)' }} />
            <div>
              <p className="text-[20px] font-semibold" style={{ color: 'rgba(255,255,255,0.9)' }}>
                {t('Loading Creator Hall of Fame')}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <p className="text-[20px] font-semibold" style={{ color: 'rgba(255,255,255,0.9)' }}>
              {t('Creator Hall of Fame could not load.')}
            </p>
            <button onClick={onRetry}
                    className="px-5 py-3 rounded-[10px] text-[16px] font-semibold transition-colors"
                    style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)',
                             border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)',
                             color: 'var(--c-amber-text)' }}>
              {t('Retry')}
            </button>
          </div>
        )}
      </div>
    </div></ModalLayer>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// MEDIA CARD — photo or video with hover preview from middle of video
// ══════════════════════════════════════════════════════════════════════════════
function MediaCard({ item, rank, imgHeight = 220, showRank = false, onClick }) {
  const [hoverVideo, setHoverVideo] = useState(false)

  const hoverPreviews = useVaultStore(s => s.hoverPreviewsEnabled)
  const handleMouseEnter = useCallback(() => {
    if (item.is_video && hoverPreviews) setHoverVideo(true)
  }, [item.is_video, hoverPreviews])

  const handleMouseLeave = useCallback(() => {
    if (item.is_video) setHoverVideo(false)
  }, [item.is_video])

  const stillSrc = imgHeight >= 300
    ? `/api/images/${item.id}/preview?w=700`
    : `/api/images/${item.id}/thumb`

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      className="rounded-[10px] overflow-hidden cursor-pointer group"
      style={{ background: 'rgba(255,255,255,0.04)', border: '0.5px solid rgba(255,255,255,0.08)' }}
    >
      <div className="relative overflow-hidden" style={{ height: imgHeight, background: 'rgba(255,255,255,0.03)' }}>
        <img
          src={stillSrc} alt=""
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          style={{ transform: hoverVideo ? 'scale(1)' : undefined }}
          onError={e => { e.target.style.display = 'none' }}
        />
        {item.is_video && <HoverVideoPreview imageId={item.id} hovered={hoverVideo} />}
        {item.is_video && !hoverVideo && <VideoDurationBadge seconds={item.duration} className="top-1.5 right-1.5" />}
        {showRank && (
          <div className="absolute top-2 left-2 z-[3]">
            <RankBadge rank={rank} />
          </div>
        )}
      </div>
      <div className="p-2.5">
        <div className="text-[12px] font-medium text-[rgba(255,255,255,0.6)] truncate mb-0.5">{item.filename}</div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <StatRow views={item.view_count} cum={item.cum_count} />
          <div className="flex items-center gap-1.5">
            <CrownCount n={item.crown_count} />
            <RankChange change={item.rank_change} />
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Gallery card ──────────────────────────────────────────────────────────────
function GalleryCard({ gallery, rank, imgHeight = 220, showRank = false, onClick }) {
  const [failed, setFailed] = useState(false)
  return (
    <div onClick={onClick}
         className="rounded-[10px] overflow-hidden cursor-pointer group"
         style={{ background: 'rgba(255,255,255,0.04)', border: '0.5px solid rgba(255,255,255,0.08)' }}>
      <div className="relative overflow-hidden" style={{ height: imgHeight, background: 'rgba(255,255,255,0.03)' }}>
        {gallery.cover_thumb && !failed
          ? <img src={gallery.cover_thumb} alt={gallery.name}
                 className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                 style={{ objectPosition: 'top center' }}
                 onError={() => setFailed(true)} />
          : <div className="w-full h-full flex items-center justify-center opacity-10"><Images size={48} /></div>
        }
        {showRank && (
          <div className="absolute top-2 left-2 z-[3]">
            <RankBadge rank={rank} />
          </div>
        )}
      </div>
      <div className="p-2.5">
        <div className="text-[12px] font-medium text-[rgba(255,255,255,0.7)] truncate mb-0.5">{gallery.name}</div>
        {gallery.creator_name && (
          <div className="text-[11px] text-[rgba(255,255,255,0.3)] truncate mb-0.5">{gallery.creator_name}</div>
        )}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <StatRow views={gallery.view_count} cum={gallery.cum_count} />
          <div className="flex items-center gap-1.5">
            <CrownCount n={gallery.crown_count} />
            <RankChange change={gallery.rank_change} />
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Tiered section ────────────────────────────────────────────────────────────
function TieredSection({ icon: Icon, iconColor, title, subtitle, items, emptyMsg, renderCard, onKnowMore, knowMoreLabel }) {
  const t = useT()
  if (!items) return null

  const inner    = items.slice(0, 3)
  const devoted  = items.slice(3, 10)
  const mentions = items.slice(10)

  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-3 mb-6">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: `${iconColor}18`, border: `0.5px solid ${iconColor}44` }}>
          <Icon size={17} style={{ color: iconColor }} />
        </div>
        <div>
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]">{title}</div>
          <div className="text-[12px] text-[rgba(255,255,255,0.3)]">{subtitle}</div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-[12px] p-10 text-center text-[15px] text-[rgba(255,255,255,0.2)]"
             style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.05)' }}>
          {emptyMsg}
        </div>
      ) : (
        <>
          {inner.length > 0 && (
            <>
              <TierLabel label={t("Inner Circle")} color={`${iconColor}80`} />
              <div className="grid gap-4 grid-stagger" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {inner.map((item, i) => renderCard(item, i + 1, 390, true))}
              </div>
            </>
          )}
          {devoted.length > 0 && (
            <>
              <TierLabel label={t("The Devoted")} color="rgba(255,255,255,0.2)" />
              <div className="grid gap-3 grid-stagger" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
                {devoted.map((item, i) => renderCard(item, i + 4, 200, true))}
              </div>
            </>
          )}
          {mentions.length > 0 && (
            <>
              <TierLabel label={t("Honourable Mentions")} color="rgba(255,255,255,0.12)" />
              <div className="grid gap-2 grid-stagger" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
                {mentions.map((item, i) => renderCard(item, i + 11, 160, false))}
              </div>
            </>
          )}
        </>
      )}
      {onKnowMore && items.length > 0 && (
        <KnowMoreButton onClick={onKnowMore} label={knowMoreLabel || 'Know more'} />
      )}
    </section>
  )
}

// ══════════════════════════════════════════════════════════════════════════════
// PAGE
// ══════════════════════════════════════════════════════════════════════════════
export default function HallOfFame() {
  const t = useT()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [statsId, setStatsId] = useState(null)
  // True when her stats were opened from the creator board itself (not a tag
  // board), so the modal leads with why she ranks where she does on it.
  const [statsFromBoard, setStatsFromBoard] = useState(false)
  const openCreatorStats = useCallback((id) => { setStatsFromBoard(false); setStatsId(id) }, [])
  const openBoardCreatorStats = useCallback((id) => { setStatsFromBoard(true); setStatsId(id) }, [])
  const [fullList, setFullList] = useState(null)   // which section's full list is open
  const [galleryStatsId, setGalleryStatsId] = useState(null)
  const [mediaStatsId, setMediaStatsId]     = useState(null)

  const locale = useVaultStore(s => s.locale)

  // Opens on whichever board was last looked at.
  const [period, setPeriod] = useState(loadHofPeriod)
  // How many periods back you're looking: 0 is the live board, 1 is yesterday /
  // last week / last month. Switching the kind of window always lands on the
  // live one, and the page always opens live — history is a visit, not a home.
  const [ago, setAgo] = useState(0)
  const selectPeriod = useCallback((p) => { setPeriod(p); setAgo(0); saveHofPeriod(p) }, [])
  const jumpToAgo = useCallback((a) => setAgo(a), [])
  const isPast = period !== 'all' && ago > 0

  // Page fetchers for the "know more" list. Wrapped in useCallback so the modal
  // resets its rows when you switch sections rather than appending to them —
  // and so it re-fetches when the period changes underneath it.
  const fetchCreators = useCallback((limit, offset) =>
    creatorsApi.hof(limit, offset, period, ago).then(r => r.data), [period, ago])
  const fetchMedia = useCallback((limit, offset) =>
    galleriesApi.hof(limit, offset, period, ago).then(r => r.data), [period, ago])
  const fetchGalleries = useCallback((limit, offset) =>
    galleriesApi.galleryHof(limit, offset, period, ago).then(r => r.data), [period, ago])

  const LISTS = {
    creators:  { title: 'All creators',  subtitle: 'Ranked by engagement — tap any of them for her full stats', fetch: fetchCreators,
                 onRowClick: (item) => { setFullList(null); openBoardCreatorStats(item.id) } },
    media:     { title: 'All photos & videos', subtitle: 'Ranked by cum taps, edges, then views', fetch: fetchMedia,
                 onRowClick: (item) => { setFullList(null); setMediaStatsId(item.id) } },
    galleries: { title: 'All galleries', subtitle: 'Ranked by time spent, cum taps, edges and visits', fetch: fetchGalleries,
                 onRowClick: (item) => { setFullList(null); setGalleryStatsId(item.id) } },
  }
  const activeList = fullList ? LISTS[fullList] : null

  // A finished period's table is final, so only the live boards poll.
  const refreshPeriod = period === 'all' || isPast ? false : 30_000
  const staleTime = isPast ? 5 * 60_000 : 15_000
  const creatorHofQuery = (p, a) => ({
    queryKey: ['creator-hof', 30, p, a],
    queryFn: () => creatorsApi.hof(30, 0, p, a).then(r => r.data),
  })
  const { data: creatorHof, isPending: creatorHofPending, isFetching: creatorHofFetching, isError: creatorHofError, isPlaceholderData: creatorHofStale, refetch: refetchCreatorHof } = useQuery({
    ...creatorHofQuery(period, ago),
    staleTime, refetchInterval: refreshPeriod,
    // Stepping through history keeps the last board on screen while the next
    // one loads, instead of flashing the full-page loader on every click.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[2] === period ? prev : undefined),
  })
  const { data: imageHof, isPending: imageHofPending, isError: imageHofError, refetch: refetchImageHof } = useQuery({
    queryKey: ['hof', 30, period, ago],
    queryFn: () => galleriesApi.hof(30, 0, period, ago).then(r => r.data),
    staleTime, refetchInterval: refreshPeriod, enabled: Array.isArray(creatorHof),
  })
  const { data: galleryHof, isPending: galleryHofPending, isError: galleryHofError, refetch: refetchGalleryHof } = useQuery({
    queryKey: ['gallery-hof', 30, period, ago],
    queryFn: () => galleriesApi.galleryHof(30, 0, period, ago).then(r => r.data),
    staleTime, refetchInterval: refreshPeriod, enabled: Array.isArray(creatorHof),
  })

  // When engagement logging started. A window that opened before this date is
  // genuinely partial, so the page says so rather than passing off four days as
  // a whole month.
  const { data: tracking } = useQuery({
    queryKey: ['activity-tracking'],
    queryFn:  () => systemApi.activityTracking().then(r => r.data),
    staleTime: 60_000,
  })
  const trackingSince = tracking?.since

  // History reaches back as far as anything was logged (events or sessions);
  // a step past that could only ever show an empty board.
  const historySince = parseUtc(tracking?.history_since)
  const canGoBack = period !== 'all' && !!historySince && periodWindowLocal(period, ago + 1)[1] > historySince

  const periodLabel = isPast
    ? pastPeriodLabel(period, ago, t, locale)
    : t(HOF_PERIODS.find(p => p.id === period)?.label ?? 'All time')
  const partialSince = partialWindowNote(period, trackingSince, ago, locale)
  const hasBoardData = [creatorHof, imageHof, galleryHof].some(items => (items ?? []).length > 0)
  const boardLoading = !hasBoardData && (imageHofPending || galleryHofPending || creatorHofPending)
  const boardFailed = !hasBoardData && (imageHofError || galleryHofError || creatorHofError)

  // The backdrop follows whoever leads the board you're looking at, so switching
  // to "This week" swaps the whole page's identity to that week's girl.
  // Only update when we have REAL data (not placeholder from the previous period),
  // so the collage holds the last confirmed #1 until the new period's data lands.
  const confirmedTopRef = useRef(null)
  if (!creatorHofStale) confirmedTopRef.current = creatorHof?.[0]?.id ?? null
  const topCreatorId = confirmedTopRef.current

  // Warm the step before this one — its board and its #1's collage photos —
  // so pressing back swaps the board and the backdrop at once instead of
  // waiting on two round trips after the click.
  useEffect(() => {
    if (!canGoBack || creatorHofStale) return
    let cancelled = false
    const prev = creatorHofQuery(period, ago + 1)
    queryClient.prefetchQuery({ ...prev, staleTime: 5 * 60_000 }).then(() => {
      if (cancelled) return
      const leader = queryClient.getQueryData(prev.queryKey)?.[0]?.id
      if (leader) queryClient.prefetchQuery(collageQuery(leader))
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, ago, canGoBack, creatorHofStale, queryClient])

  // The creator board is the centrepiece. Keep the whole viewport covered until
  // the selected period's creator ranking is available, and surface a retry if
  // the request fails instead of leaving an empty hero above the other boards.
  if (!Array.isArray(creatorHof)) {
    return <FullPageHofState loading={creatorHofFetching || creatorHofPending}
                              onRetry={refetchCreatorHof} t={t} />
  }

  return (
    <div className="flex-1" style={{ background: '#0e0e0e', position: 'relative', minHeight: '100%' }}>
      {/* No own overflow here — Layout's <main> is the scroll container. A local
          overflow-y-auto would trap position:sticky, so the pinned backdrop
          below anchors to <main>, not this div. */}
      {/* Living collage backdrop. A zero-height sticky anchor pins a viewport-tall
          layer that stays put while you scroll — so the blurred tiles never
          repaint on scroll (that was the jank). It drifts via CSS and swaps
          identity when your #1 creator changes. */}
      <div aria-hidden style={{ position: 'sticky', top: 0, height: 0, zIndex: 0 }}>
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '100vh',
                      overflow: 'hidden', pointerEvents: 'none' }}>
          <CreatorCollageBackground creatorId={topCreatorId} />
        </div>
      </div>

      <CreatorStatsModal creatorId={statsId} onClose={() => setStatsId(null)}
                         board={statsFromBoard ? { period, ago: isPast ? ago : 0, label: periodLabel } : undefined} />

      <HofFullListModal
        open={!!activeList}
        title={activeList?.title}
        subtitle={activeList?.subtitle}
        fetchPage={activeList?.fetch}
        onRowClick={activeList?.onRowClick}
        onClose={() => setFullList(null)}
      />

      <GalleryStatsModal galleryId={galleryStatsId} onClose={() => setGalleryStatsId(null)} />
      <MediaStatsModal   imageId={mediaStatsId}     onClose={() => setMediaStatsId(null)} />

      <div className="max-w-[1400px] mx-auto px-8 py-10" style={{ position: 'relative', zIndex: 1 }}>

        <div className="flex flex-wrap items-center justify-between gap-6 mb-14">
          <div className="flex items-center gap-4">
            <div className="flex items-center justify-center w-14 h-14 rounded-[14px]"
                 style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)',
                          boxShadow: '0 0 30px 4px color-mix(in srgb, var(--c-amber) 12%, transparent)' }}>
              <Trophy size={26} style={{ color: 'var(--c-amber-text)' }} />
            </div>
            <div>
              <h1 className="text-[32px] font-bold text-[rgba(255,255,255,0.95)]"><LocalizedText text={"Hall of Fame"} before={" "} after={" "} />{period !== 'all' && (
                  <span className="ml-3 text-[20px] font-semibold" style={{ color: 'var(--c-amber-text)' }}>
                    {periodLabel}
                  </span>
                )}
              </h1>
              <p className="text-[16px] text-[rgba(255,255,255,0.35)] mt-0.5">
                {isPast
                  ? t('Final standings — {range}', { range: pastPeriodRange(period, ago, locale) })
                  : PERIOD_SUBTITLE[period]}
              </p>
              {partialSince && (
                <p className="text-[16px] mt-1" style={{ color: 'color-mix(in srgb, var(--c-amber) 75%, transparent)' }}><LocalizedText text={"Partial — engagement has only been tracked since"} before={" "} after={" "} />{partialSince}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {period !== 'all' && (
              <HofPeriodStepper
                period={period}
                ago={ago}
                historySince={historySince}
                label={periodLabel}
                canBack={canGoBack}
                canForward={ago > 0}
                onBack={() => setAgo(a => a + 1)}
                onForward={() => setAgo(a => Math.max(0, a - 1))}
                onNow={() => setAgo(0)}
                onJump={jumpToAgo}
                backTitle={t({ day: 'Previous day', week: 'Previous week', month: 'Previous month' }[period])}
                forwardTitle={t({ day: 'Next day', week: 'Next week', month: 'Next month' }[period])}
                nowLabel={t({ day: 'Today', week: 'This week', month: 'This month' }[period])}
              />
            )}
            <HofPeriodToggle value={period} onChange={selectPeriod} />
          </div>
        </div>

        {/* While the next period loads, the previous board stays up but dims, so
            it never reads as that period's result. */}
        <div className="flex flex-col gap-20"
             style={{ opacity: creatorHofStale ? 0.35 : 1, transition: 'opacity 200ms ease',
                      pointerEvents: creatorHofStale ? 'none' : undefined }}>

          {/* CreatorSection renders nothing when empty, which on a freshly-reset
              board reads as a broken page rather than an empty one. */}
          {boardLoading ? (
            <div className="rounded-[14px] p-16 text-center"
                 style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.06)' }}>
              <p className="text-[18px]" style={{ color: 'rgba(255,255,255,0.45)' }}>{t('Loading…')}</p>
            </div>
          ) : boardFailed ? (
            <div className="rounded-[14px] p-16 text-center"
                 style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.06)' }}>
              <p className="text-[18px] mb-4" style={{ color: 'rgba(255,255,255,0.55)' }}>{t('Hall of Fame could not load.')}</p>
              <button onClick={() => { refetchCreatorHof(); refetchImageHof(); refetchGalleryHof() }}
                      className="px-4 py-2 rounded-[10px] text-[16px] font-semibold transition-colors"
                      style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)',
                               border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)', color: 'var(--c-amber-text)' }}>
                {t('Retry')}
              </button>
            </div>
          ) : !hasBoardData ? (
            <div className="rounded-[14px] p-16 text-center"
                 style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.06)' }}>
              <Trophy size={32} style={{ color: 'color-mix(in srgb, var(--c-amber) 35%, transparent)', margin: '0 auto 16px' }} />
              <p className="text-[18px]" style={{ color: 'rgba(255,255,255,0.4)' }}>
                {isPast ? t('Nothing was logged in this period — no board, no champion.') : PERIOD_EMPTY[period]}
              </p>
              {isPast ? (
                <button onClick={() => setAgo(0)}
                        className="mt-5 px-4 py-2 rounded-[10px] text-[16px] font-semibold transition-colors"
                        style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)',
                                 border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)', color: 'var(--c-amber-text)' }}>
                  {t('Back to the live board')}
                </button>
              ) : period !== 'all' && (
                <button onClick={() => selectPeriod('all')}
                        className="mt-5 px-4 py-2 rounded-[10px] text-[16px] font-semibold transition-colors"
                        style={{ background: 'color-mix(in srgb, var(--c-amber) 15%, transparent)',
                                 border: '0.5px solid color-mix(in srgb, var(--c-amber) 35%, transparent)', color: 'var(--c-amber-text)' }}><LocalizedText text={"See all time instead"} before={" "} after={" "} /></button>
              )}
            </div>
          ) : (
          <>
          <CreatorSection creators={creatorHof} onCreatorClick={openBoardCreatorStats}
                          heroLabel={isPast ? t('#1 · {period} champion', { period: periodLabel }) : undefined}
                          onKnowMore={() => setFullList('creators')} />

          <TieredSection
            icon={Film}
            iconColor="var(--c-pink)"
            title={t("Media Hall of Fame")}
            subtitle={t("Individual photos and videos ranked by view count. High-view images with many cum taps earn their place here.")}
            items={imageHof}
            emptyMsg={t("Open images and videos in galleries to start building this list")}
            renderCard={(item, rank, h, showRank) => (
              <MediaCard key={item.id} item={item} rank={rank} imgHeight={h} showRank={showRank}
                         onClick={() => setMediaStatsId(item.id)} />
            )}
            onKnowMore={() => setFullList('media')}
            knowMoreLabel={t("See all photos & videos")}
          />

          {(galleryHof ?? []).length > 0 && (
            <TieredSection
              icon={Images}
              iconColor="var(--c-accent)"
              title={t("Gallery Hall of Fame")}
              subtitle={t("Full galleries ranked by total view count. Reflects which collections you return to most — not just opened once.")}
              items={galleryHof}
              emptyMsg={t("Browse galleries to build this list")}
              renderCard={(g, rank, h, showRank) => (
                <GalleryCard key={g.id} gallery={g} rank={rank} imgHeight={h} showRank={showRank}
                             onClick={() => setGalleryStatsId(g.id)} />
              )}
              onKnowMore={() => setFullList('galleries')}
              knowMoreLabel={t("See all galleries")}
            />
          )}
          </>
          )}

          <SubscriptionPeriodHof period={period} ago={isPast ? ago : 0}
            renderBoard={({ media, galleries }) => (
              <div className="flex flex-col gap-14">
                <TieredSection
                  icon={Film}
                  iconColor="var(--c-pink)"
                  title={t('Photos & videos')}
                  subtitle={t('Ranked by cum taps, edges, then views')}
                  items={media}
                  emptyMsg={t('Nothing from this month has views, edges or cums in this period yet.')}
                  renderCard={(item, rank, h, showRank) => (
                    <MediaCard key={item.id} item={item} rank={rank} imgHeight={h} showRank={showRank}
                               onClick={() => setMediaStatsId(item.id)} />
                  )}
                />
                {galleries.length > 0 && (
                  <TieredSection
                    icon={Images}
                    iconColor="var(--c-accent)"
                    title={t('Galleries')}
                    subtitle={t('Galleries of this month, ranked by everything their files earned')}
                    items={galleries}
                    emptyMsg=""
                    renderCard={(g, rank, h, showRank) => (
                      <GalleryCard key={g.id} gallery={g} rank={rank} imgHeight={h} showRank={showRank}
                                   onClick={() => setGalleryStatsId(g.id)} />
                    )}
                  />
                )}
              </div>
            )} />

          <TagRankingSection period={period} ago={isPast ? ago : 0}
                             onMediaClick={setMediaStatsId}
                             onGalleryClick={setGalleryStatsId}
                             onCreatorClick={openCreatorStats} />

          <FavoriteTagHofs period={period} ago={isPast ? ago : 0}
                           onMediaClick={setMediaStatsId}
                           onGalleryClick={setGalleryStatsId}
                           onCreatorClick={openCreatorStats} />

        </div>
      </div>
    </div>
  )
}
