/**
 * <GalleryStatsModal /> — the gallery-level counterpart to the creator stats
 * modal. Opened from the Hall of Fame (card or full list).
 */
import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Images, TrendingUp, Star, Calendar, Trophy, Droplets, Waves,
  Clock, Eye, Tag as TagIcon, Film, HardDrive, ArrowUpRight,
} from 'lucide-react'
import { galleriesApi } from '../../lib/api'
import { useT } from '../../i18n'
import {
  StatsModalShell, LoadingBody, Panel, Stat, Standout, TagChip,
  fmtDuration, fmtDate, num,
} from './StatsKit'
import HonoursPanel from './HonoursPanel'

export default function GalleryStatsModal({ galleryId, onClose }) {
  const t = useT()
  const navigate = useNavigate()
  const open = !!galleryId

  const { data: d, isLoading } = useQuery({
    queryKey: ['gallery-stats', galleryId],
    queryFn: () => galleriesApi.detailStats(galleryId).then(r => r.data),
    enabled: open,
    staleTime: 0,
  })

  const go = (path) => { onClose(); navigate(path) }

  return (
    <StatsModalShell open={open} onClose={onClose}>
      {(isLoading || !d) ? <LoadingBody /> : (
        <>
          {/* ── Hero ───────────────────────────────────────────────────── */}
          <div className="relative overflow-hidden rounded-[16px] mb-6"
               style={{ border: '0.5px solid color-mix(in srgb, var(--c-accent) 35%, transparent)',
                        boxShadow: '0 0 50px 8px color-mix(in srgb, var(--c-accent) 13%, transparent)' }}>
            {d.cover_thumb && (
              <img src={d.cover_thumb} alt="" aria-hidden
                   style={{ position: 'absolute', inset: 0, width: '100%', height: '100%',
                            objectFit: 'cover', opacity: 0.16, filter: 'blur(18px)' }} />
            )}
            <div className="relative flex items-start gap-5 p-6">
              {d.cover_thumb && (
                <img src={d.cover_thumb} alt=""
                     className="rounded-[12px] flex-shrink-0"
                     style={{ width: 128, height: 128, objectFit: 'cover',
                              border: '0.5px solid rgba(255,255,255,0.15)' }} />
              )}
              <div className="flex flex-col gap-3 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Trophy size={16} style={{ color: 'var(--c-amber-text)' }} />
                  <span style={{ fontSize: 16, fontWeight: 700, textTransform: 'uppercase',
                                 letterSpacing: '0.12em', color: 'var(--c-amber-text)' }}>
                    {d.rank ? t('#{rank} of {count} galleries', { rank: d.rank, count: num(d.total_galleries_ranked) }) : t('Gallery')}
                  </span>
                </div>
                <h2 style={{ fontSize: 34, fontWeight: 800, color: 'rgba(255,255,255,0.96)', lineHeight: 1.1 }}>
                  {d.name}
                </h2>
                {d.creators?.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {d.creators.map(c => (
                      <button key={c.id} onClick={() => go(`/creators/${c.id}`)}
                              className="px-2.5 py-1 rounded-full cursor-pointer transition-colors hover:bg-white/10"
                              style={{ fontSize: 16, color: 'var(--c-accent-text)',
                                       background: 'color-mix(in srgb, var(--c-accent) 15%, transparent)',
                                       border: '0.5px solid color-mix(in srgb, var(--c-accent) 30%, transparent)' }}>
                        {c.name} <ArrowUpRight size={12} className="inline" />
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex items-end gap-6 flex-wrap mt-1">
                  <div className="flex flex-col">
                    <span className="flex items-center gap-2" style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)' }}>
                      <Clock size={15} /> {t('Time spent here')}
                    </span>
                    <span style={{ fontSize: 30, fontWeight: 800, color: 'var(--c-accent-text)', lineHeight: 1.1 }}>
                      {fmtDuration(d.view_seconds) || '—'}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="flex items-center gap-2" style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)' }}>
                      <Droplets size={15} /> {t('Os')}
                    </span>
                    <span style={{ fontSize: 30, fontWeight: 800, color: 'var(--c-pink-text)', lineHeight: 1.1 }}>
                      {num(d.cum_count)}
                    </span>
                  </div>
                  {d.edge_count > 0 && (
                    <div className="flex flex-col">
                      <span className="flex items-center gap-2" style={{ fontSize: 16, color: 'rgba(255,255,255,0.4)' }}>
                        <Waves size={15} /> {t('Edges')}
                      </span>
                      <span style={{ fontSize: 30, fontWeight: 800, color: '#A89FE8', lineHeight: 1.1 }}>
                        {num(d.edge_count)}
                      </span>
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.5)', lineHeight: 1.5, maxWidth: 620 }}>
                  {t('Holds')} <b style={{ color: 'var(--c-accent-text)' }}>{d.share_of_total_time}%</b> {t('of all your viewing time')}
                  {t('and')} <b style={{ color: 'var(--c-pink-text)' }}>{d.share_of_total_cum}%</b> {t('of your lifetime Os.')}
                </div>
              </div>
            </div>
          </div>

          <HonoursPanel crowns={d.crowns}
                        subtitle="Hall of Fame periods this gallery has topped — each one minted a card that can never be won again"
                        beatTitle="How many galleries it beat that period" />

          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>

            {/* ── Contents ─────────────────────────────────────────────── */}
            <Panel icon={Images} title="Contents" subtitle="What's in here" accent="var(--c-accent)">
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
                <Stat label="Photos" value={num(d.photo_count)} />
                <Stat label="Videos" value={num(d.video_count)} />
                <Stat label="On disk" value={`${d.total_size_gb ?? 0} GB`} />
                <Stat label="Total views" value={num(d.total_views)}
                      sub={`${num(d.image_views)} media · ${num(d.gallery_views)} gallery`} />
                <Stat label="Video runtime"
                      value={d.video_count_known_len > 0 ? (fmtDuration(d.video_runtime_sec) || '—') : '—'}
                      sub={d.video_count > 0 && d.video_count_known_len < d.video_count
                        ? `length known for ${d.video_count_known_len}/${d.video_count}` : undefined} />
                <Stat label="Time on videos" value={fmtDuration(d.video_watch_seconds) || '—'} accent="var(--c-accent-text)" />
              </div>
            </Panel>

            {/* ── Intensity ────────────────────────────────────────────── */}
            <Panel icon={TrendingUp} title="Intensity" subtitle="How hard it's been used" accent="var(--c-pink-text)">
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
                <Stat label="Os / hour" value={d.os_per_hour ?? 0} accent="var(--c-pink-text)" />
                <Stat label="Os / view" value={d.os_per_view ?? 0} accent="var(--c-pink-text)" />
                <Stat label="Views / item" value={d.views_per_photo ?? 0} />
                <Stat label="Share of your Os" value={`${d.share_of_total_cum ?? 0}%`} accent="var(--c-pink-text)" />
                <Stat label="Share of your time" value={`${d.share_of_total_time ?? 0}%`} accent="var(--c-accent-text)" />
                <Stat label="Sessions logged" value={num(d.session_count)} />
                {d.avg_dwell_seconds > 0 && (
                  <Stat label="Seconds per photo" value={`${d.avg_dwell_seconds}s`} accent="var(--c-green-text)" />
                )}
                {d.edge_count > 0 && (
                  <Stat label="Edges per O" value={d.edges_per_cum ? `${d.edges_per_cum}×` : '—'} accent="#A89FE8" />
                )}
                <Stat label="Hall of Fame score" value={num(d.hof_score)} accent="var(--c-amber-text)"
                      sub={d.rank ? `#${d.rank} of ${num(d.total_galleries_ranked)}` : undefined} />
              </div>
              {d.points_to_first > 0 && d.leader_name && (
                <div className="rounded-[10px] px-4 py-3 mt-3"
                     style={{ background: 'color-mix(in srgb, var(--c-amber) 7%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-amber) 22%, transparent)' }}>
                  <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.55)', lineHeight: 1.5 }}>
                    <b style={{ color: 'var(--c-amber-text)' }}>{num(d.points_to_first)} {t('points')}</b> {t('behind')} “{d.leader_name}”
                    {' '}— {t('about')} <b style={{ color: 'var(--c-amber-text)' }}>{Math.ceil(d.points_to_first / 120)} {t('more Os')}</b>.
                  </div>
                </div>
              )}
            </Panel>

            {/* ── Standouts ────────────────────────────────────────────── */}
            <Panel icon={Star} title="Standouts" subtitle="The ones that earned it" accent="var(--c-amber-text)">
              <div className="flex flex-col gap-2">
                {d.most_gooned && (
                  <Standout label="Most-gooned" accent="var(--c-pink-text)"
                            thumb={`/api/images/${d.most_gooned.id}/thumb`}
                            title={d.most_gooned.filename}
                            meta={`${num(d.most_gooned.cum_count)} Os · ${num(d.most_gooned.view_count)} views`}
                            onClick={() => go(`/galleries/${d.id}?openImage=${d.most_gooned.id}`)} />
                )}
                {d.most_edged && (
                  <Standout label="Most-edged" accent="#A89FE8"
                            thumb={`/api/images/${d.most_edged.id}/thumb`}
                            title={d.most_edged.filename}
                            meta={`${num(d.most_edged.edge_count)} edges`}
                            onClick={() => go(`/galleries/${d.id}?openImage=${d.most_edged.id}`)} />
                )}
                {d.most_viewed && (
                  <Standout label="Most-viewed" accent="var(--c-accent)"
                            thumb={`/api/images/${d.most_viewed.id}/thumb`}
                            title={d.most_viewed.filename}
                            meta={`${num(d.most_viewed.view_count)} views`}
                            onClick={() => go(`/galleries/${d.id}?openImage=${d.most_viewed.id}`)} />
                )}
                {d.longest_watched && (
                  <Standout label="Longest watched" accent="var(--c-accent-text)"
                            thumb={`/api/images/${d.longest_watched.id}/thumb`}
                            title={d.longest_watched.filename}
                            meta={fmtDuration(d.longest_watched.view_seconds)}
                            onClick={() => go(`/galleries/${d.id}?openImage=${d.longest_watched.id}`)} />
                )}
                {!d.most_gooned && !d.most_viewed && (
                  <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.25)' }}>{t('Nothing stands out yet')}</div>
                )}
              </div>
            </Panel>

            {/* ── Curation & timeline ──────────────────────────────────── */}
            <Panel icon={Calendar} title="Curation & timeline" subtitle="How well kept, and since when" accent="var(--c-green)">
              <div className="grid gap-3 mb-3" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
                <Stat label="Avg photo rating"
                      value={d.avg_image_rating ? d.avg_image_rating : '—'}
                      sub={d.rated_count ? `${d.rated_count} rated` : 'none rated'}
                      accent="var(--c-amber-text)" />
                <Stat label="Gallery rating" value={d.rating ? d.rating : '—'} accent="var(--c-amber-text)" />
                <Stat label="Favourites" value={num(d.favorite_count)} />
                <Stat label="AI tagged" value={`${d.tagged_pct ?? 0}%`}
                      sub={t('{count} files', { count: num(d.ai_tagged_count) })} />
                <Stat label="Added" value={fmtDate(d.first_added_at || d.created_at)} />
                <Stat label="Last opened" value={fmtDate(d.last_viewed_at)} />
              </div>
              {d.top_tags?.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-2" style={{ fontSize: 16, color: 'rgba(255,255,255,0.35)' }}>
                    <TagIcon size={14} /> {t('Most common tags')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {d.top_tags.map(t => (
                      <TagChip key={t.name} name={t.name} source={t.source} count={t.count} />
                    ))}
                  </div>
                </div>
              )}
            </Panel>
          </div>

            <button onClick={() => go(`/galleries/${d.id}`)}
                  className="w-full mt-4 py-3 rounded-[10px] cursor-pointer transition-colors hover:bg-white/10"
                  style={{ fontSize: 17, fontWeight: 600, color: 'var(--c-accent-text)',
                           background: 'color-mix(in srgb, var(--c-accent) 15%, transparent)',
                           border: '0.5px solid color-mix(in srgb, var(--c-accent) 35%, transparent)' }}>
            {t('Open gallery')} →
          </button>
        </>
      )}
    </StatsModalShell>
  )
}
