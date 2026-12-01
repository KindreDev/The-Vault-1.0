import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Hash, X } from 'lucide-react'
import { insightsApi } from '../../lib/api'
import { useT } from '../../i18n'
import ModalLayer from '../ModalLayer'
import TagHallOfFame from './TagHallOfFame'

const MEDALS = { 1: '#F5C542', 2: '#C9D1D9', 3: '#D08B5B' }
const PODIUM = [{ rank: 2, height: 360 }, { rank: 1, height: 440 }, { rank: 3, height: 320 }]

const label = (name) => (name || '').replaceAll('_', ' ')

function Stats({ tag, t }) {
  return (
    <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[16px] text-white/55">
      <span>{t('{count} files', { count: tag.files.toLocaleString() })}</span>
      {tag.cum_count > 0 && <span style={{ color: 'var(--c-pink-text)' }}>{tag.cum_count} 💦</span>}
      {tag.edge_count > 0 && <span>{t('{count} edges', { count: tag.edge_count })}</span>}
    </div>
  )
}

function TagCard({ tag, height, big, onClick }) {
  const t = useT()
  const medal = MEDALS[tag.rank]
  return (
    <button type="button" onClick={onClick}
            className="relative rounded-[14px] overflow-hidden text-left cursor-pointer group w-full"
            style={{ height, background: 'rgba(255,255,255,0.04)',
                     border: `${medal ? 1.5 : 0.5}px solid ${medal ? `${medal}88` : 'rgba(255,255,255,0.08)'}`,
                     boxShadow: medal && big ? `0 0 32px ${medal}33` : 'none' }}>
      {tag.best_image_id && (
        <img src={big ? `/api/images/${tag.best_image_id}/preview?w=700` : `/api/images/${tag.best_image_id}/thumb`} alt="" loading="lazy"
             className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
      )}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.25) 45%, rgba(0,0,0,0) 70%)' }} />
      <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full font-bold"
            style={{ background: 'rgba(0,0,0,0.65)', color: medal || 'rgba(255,255,255,0.75)', fontSize: big ? 20 : 16 }}>
        #{tag.rank}
      </span>
      <div className="absolute bottom-0 left-0 right-0 p-4 flex flex-col gap-1">
        <div className="flex items-center gap-1.5 font-bold text-white truncate" style={{ fontSize: big ? 26 : 18 }}>
          <Hash size={big ? 20 : 15} style={{ color: 'var(--c-pink)', flexShrink: 0 }} /> <span className="truncate">{label(tag.name)}</span>
        </div>
        <Stats tag={tag} t={t} />
      </div>
    </button>
  )
}

// Tag Hall of Fame: tags ranked against each other by how much you goon to
// files that have them, on the same period as the rest of the page. Clicking
// a tag opens its own board (best files, galleries and creators for it).
export default function TagRankingSection({ period, ago = 0, onMediaClick, onGalleryClick, onCreatorClick }) {
  const t = useT()
  const [openTag, setOpenTag] = useState(null)
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['insights', 'tag-ranking', period, ago],
    queryFn: () => insightsApi.tagRanking(period, ago, 30).then(r => r.data),
    staleTime: 60000,
  })
  const tags = data ?? []
  const podium = PODIUM.map(p => ({ ...p, tag: tags.find(x => x.rank === p.rank) })).filter(p => p.tag)
  const devoted = tags.filter(x => x.rank >= 4 && x.rank <= 10)
  const mentions = tags.filter(x => x.rank > 10)
  const closeThen = (fn) => (id) => { setOpenTag(null); fn?.(id) }

  useEffect(() => {
    if (!openTag) return
    const onKey = (e) => { if (e.key === 'Escape') setOpenTag(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openTag])

  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-3 mb-6">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: 'color-mix(in srgb, var(--c-pink) 12%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-pink) 30%, transparent)' }}>
          <Hash size={17} style={{ color: 'var(--c-pink)' }} />
        </div>
        <div>
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]">{t('Tag Hall of Fame')}</div>
          <div className="text-[16px] text-[rgba(255,255,255,0.4)]">{t('Your most gooned tags. Click a tag for its best files, galleries and creators.')}</div>
        </div>
      </div>

      {isPending ? (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          {PODIUM.map(p => <div key={p.rank} className="skeleton rounded-[14px]" style={{ height: p.height }} />)}
        </div>
      ) : isError ? (
        <div className="rounded-[12px] p-8 text-center" style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.05)' }}>
          <p className="text-[16px] mb-3 text-white/50">{t('Tag Hall of Fame could not load.')}</p>
          <button type="button" onClick={() => refetch()} className="px-4 py-2 rounded-[10px] text-[16px] font-semibold"
                  style={{ background: 'color-mix(in srgb, var(--c-pink) 15%, transparent)', color: 'var(--c-pink-text)' }}>{t('Retry')}</button>
        </div>
      ) : !tags.length ? (
        <div className="rounded-[12px] p-10 text-center text-[16px] text-white/40"
             style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.05)' }}>
          {t('No tagged file has views, edges or cums in this period yet.')}
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          <div className="grid gap-4 items-end" style={{ gridTemplateColumns: `repeat(${podium.length}, 1fr)` }}>
            {podium.map(p => <TagCard key={p.rank} tag={p.tag} height={p.height} big onClick={() => setOpenTag(p.tag)} />)}
          </div>
          {devoted.length > 0 && (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
              {devoted.map(tag => <TagCard key={tag.id} tag={tag} height={220} onClick={() => setOpenTag(tag)} />)}
            </div>
          )}
          {mentions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {mentions.map(tag => (
                <button key={tag.id} type="button" onClick={() => setOpenTag(tag)}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-full text-[16px] cursor-pointer transition-colors hover:bg-[rgba(255,255,255,0.08)]"
                        style={{ background: 'rgba(255,255,255,0.04)', border: '0.5px solid rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)' }}>
                  <span className="text-white/40">#{tag.rank}</span> {label(tag.name)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {openTag && (
        <ModalLayer>
          <div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in backdrop-blur-md"
               style={{ background: 'rgba(0,0,0,0.65)' }} onMouseDown={() => setOpenTag(null)}>
            <div className="rounded-[16px] shadow-2xl animate-modal-pop flex flex-col max-h-[88vh] w-full max-w-6xl mx-4"
                 style={{ background: '#151515', border: '0.5px solid color-mix(in srgb, var(--c-pink) 35%, transparent)' }}
                 onMouseDown={e => e.stopPropagation()}>
              <div className="flex justify-end px-5 pt-4 flex-shrink-0">
                <button type="button" onClick={() => setOpenTag(null)} className="text-white/40 hover:text-white cursor-pointer"><X size={20} /></button>
              </div>
              <div className="px-7 pb-7 overflow-y-auto" style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.1) transparent' }}>
                <TagHallOfFame key={openTag.id} period={period} ago={ago} initialTag={{ id: openTag.id, name: openTag.name }}
                               onMediaClick={closeThen(onMediaClick)} onGalleryClick={closeThen(onGalleryClick)}
                               onCreatorClick={closeThen(onCreatorClick)} />
              </div>
            </div>
          </div>
        </ModalLayer>
      )}
    </section>
  )
}
