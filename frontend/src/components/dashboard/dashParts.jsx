import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Images, Play, RotateCw, Waves } from 'lucide-react'
import HoverVideoPreview from '../HoverVideoPreview'
import VideoDurationBadge from '../VideoDurationBadge'
import { creatorTypeColors } from '../../lib/entityColors'
import { useT } from '../../i18n'

const TYPE_COLORS = creatorTypeColors(20)

// ── Portrait card ─────────────────────────────────────────────────────────────
export function PortraitCard({ imgSrc, title, sub, onClick, onContextMenu, fallbackIcon, videoId, duration, badge }) {
  const [failed, setFailed] = useState(false)
  const [hovered, setHovered] = useState(false)
  return (
    <div onClick={onClick} onContextMenu={onContextMenu}
         onMouseEnter={videoId ? () => setHovered(true) : undefined}
         onMouseLeave={videoId ? () => setHovered(false) : undefined}
         className="rounded-[10px] overflow-hidden cursor-pointer group flex flex-col min-w-0"
         style={{ background: 'rgba(255,255,255,0.04)', border: '0.5px solid rgba(255,255,255,0.08)', aspectRatio: '2/3' }}>
      <div className="flex-1 overflow-hidden relative" style={{ background: 'rgba(255,255,255,0.05)' }}>
        {imgSrc && !failed
          ? <img src={imgSrc} alt={title} loading="lazy"
                 className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                 onError={() => setFailed(true)} />
          : <div className="w-full h-full flex items-center justify-center">
              {fallbackIcon || <Images size={28} style={{ color: 'rgba(255,255,255,0.1)' }} />}
            </div>
        }
        {/* Videos play a live muted preview while hovered */}
        {videoId && <HoverVideoPreview imageId={videoId} hovered={hovered} />}
        {videoId && !hovered && <VideoDurationBadge seconds={duration} />}
        {badge && (
          <span className="absolute top-1.5 left-1.5 z-[2] px-2 rounded-full text-[16px] font-semibold"
                style={{ background: 'rgba(0,0,0,0.65)', color: 'var(--c-amber-text)' }}>{badge}</span>
        )}
      </div>
      <div className="p-2 flex-shrink-0">
        <div className="text-[16px] font-medium text-[rgba(255,255,255,0.85)] truncate">{title}</div>
        {sub && <div className="text-[16px] text-[rgba(255,255,255,0.4)] mt-0.5 truncate">{sub}</div>}
      </div>
    </div>
  )
}

// One card for any item a Dashboard feed returns (file, gallery, creator,
// funscript). `sub` and `badge` are the widget's own wording.
export function FeedCard({ item, sub, badge, onContextMenu }) {
  const navigate = useNavigate()
  if (item.kind === 'gallery') {
    return <PortraitCard imgSrc={item.cover_thumb} title={item.name} sub={sub} badge={badge}
                         onClick={() => navigate(`/galleries/${item.id}`)}
                         onContextMenu={onContextMenu ? (e) => onContextMenu(e, item, 'gallery') : undefined} />
  }
  if (item.kind === 'creator') {
    const tc = TYPE_COLORS[item.creator_type] || TYPE_COLORS.custom
    const initials = (item.name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
    return <PortraitCard imgSrc={item.avatar_path ? `/api/creators/${item.id}/avatar-thumb?size=480` : null}
                         title={item.title || item.name} sub={sub} badge={badge}
                         onClick={() => navigate(`/creators/${item.id}`)}
                         fallbackIcon={<span className="text-[40px] font-semibold select-none" style={{ color: tc.text, opacity: 0.7 }}>{initials}</span>} />
  }
  if (item.kind === 'script') {
    return <PortraitCard imgSrc={item.source_image_id ? `/api/images/${item.source_image_id}/thumb` : null}
                         title={item.name} sub={sub} badge={badge}
                         onClick={() => navigate(`/funscripts?script=${item.id}`)}
                         fallbackIcon={<Waves size={30} style={{ color: 'rgba(255,255,255,0.15)' }} />} />
  }
  const isVideo = item.kind === 'video' || item.is_video
  return <PortraitCard imgSrc={`/api/images/${item.id}/thumb`} title={item.filename} sub={sub ?? item.gallery_name}
                       badge={badge} videoId={isVideo ? item.id : undefined} duration={item.duration}
                       onClick={() => navigate(`/galleries/${item.gallery_id}?openImage=${item.id}`)}
                       onContextMenu={onContextMenu ? (e) => onContextMenu(e, item, isVideo ? 'video' : 'image') : undefined}
                       fallbackIcon={isVideo ? <Play size={28} style={{ color: 'rgba(255,255,255,0.1)' }} /> : undefined} />
}

// ── Grids and states ──────────────────────────────────────────────────────────
// Exactly `rows` rows of `cols` cards, so the row count you pick is what shows.
export function CardGrid({ cols, rows = 1, items, renderItem }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {(items ?? []).slice(0, cols * rows).map(renderItem)}
    </div>
  )
}

export function SkeletonGrid({ cols, rows = 1 }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {Array.from({ length: cols * rows }).map((_, i) => (
        <div key={i} className="skeleton rounded-[10px]" style={{ aspectRatio: '2/3' }} />
      ))}
    </div>
  )
}

export function StateText({ children }) {
  return <div className="text-[16px] py-6" style={{ color: 'rgba(255,255,255,0.4)' }}>{children}</div>
}

export function ErrorRetry({ onRetry, text }) {
  const t = useT()
  return (
    <div className="flex items-center gap-3 py-5">
      <span className="text-[16px]" style={{ color: 'rgba(255,255,255,0.5)' }}>{text || t('This could not load.')}</span>
      <button type="button" onClick={onRetry}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[16px] cursor-pointer"
              style={{ background: 'color-mix(in srgb, var(--c-accent) 15%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 30%, transparent)' }}>
        <RotateCw size={14} /> {t('Retry')}
      </button>
    </div>
  )
}

// Loading → skeletons, failed → retry, empty → text, otherwise the grid.
export function FeedBody({ query, items, cols, rows, emptyText, renderItem }) {
  if (query.isPending) return <SkeletonGrid cols={cols} rows={rows} />
  if (query.isError) return <ErrorRetry onRetry={() => query.refetch()} />
  if (!items?.length) return <StateText>{emptyText}</StateText>
  return <CardGrid cols={cols} rows={rows} items={items} renderItem={renderItem} />
}

// ── Header bits ───────────────────────────────────────────────────────────────
export function SectionHeader({ icon: Icon, iconColor, title, children, action }) {
  return (
    <div className="flex items-center gap-3 mb-3 flex-wrap">
      <div className="flex items-center gap-2 text-[17px] font-medium text-[rgba(255,255,255,0.85)]">
        {Icon && <Icon size={16} style={{ color: iconColor }} />} {title}
      </div>
      {children}
      {action && <div className="ml-auto flex items-center gap-3">{action}</div>}
    </div>
  )
}

export function HeaderButton({ onClick, icon: Icon, children }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1.5 text-[16px] cursor-pointer"
            style={{ color: 'var(--c-accent)' }}>
      {Icon && <Icon size={14} />} {children}
    </button>
  )
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="flex items-center gap-0.5 p-0.5 rounded-full w-fit" role="group" aria-label={label}
         style={{ background: 'rgba(0,0,0,0.2)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 25%, transparent)' }}>
      {options.map(o => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} aria-pressed={value === o.value}
                title={o.title}
                className="px-2.5 py-0.5 rounded-full cursor-pointer"
                style={{ fontSize: 16, background: value === o.value ? 'color-mix(in srgb, var(--c-accent) 28%, transparent)' : 'transparent', color: value === o.value ? 'var(--c-accent-text)' : 'rgba(255,255,255,0.45)' }}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function RowsToggle({ value = 1, onChange }) {
  const t = useT()
  return (
    <Segmented label={t('Rows')} value={value} onChange={onChange}
               options={[1, 2, 3].map(n => ({ value: n, label: String(n), title: t('{count} rows', { count: n }) }))} />
  )
}

// ── Rail card ─────────────────────────────────────────────────────────────────
export function RailCard({ icon: Icon, iconColor, title, action, children }) {
  return (
    <div className="rounded-[12px] p-4"
         style={{ background: 'rgba(255,255,255,0.03)', border: '0.5px solid rgba(255,255,255,0.07)' }}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-1.5 font-medium uppercase tracking-wider min-w-0"
             style={{ fontSize: 16, color: 'rgba(255,255,255,0.35)' }}>
          {Icon && <Icon size={14} style={{ color: iconColor, flexShrink: 0 }} />} <span className="truncate">{title}</span>
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}

export function RailLink({ onClick, children }) {
  return (
    <button type="button" onClick={onClick} className="text-[16px] cursor-pointer flex-shrink-0" style={{ color: 'var(--c-accent)' }}>
      {children}
    </button>
  )
}
