import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Heart } from 'lucide-react'
import { tagsApi } from '../../lib/api'
import { useT } from '../../i18n'
import TagHallOfFame from './TagHallOfFame'

const PREF_KEY = 'vault.hof.favoriteTag'
const label = (name) => (name || '').replaceAll('_', ' ')

function readPref() {
  try { return Number(localStorage.getItem(PREF_KEY)) || null } catch { return null }
}
function savePref(id) {
  try { localStorage.setItem(PREF_KEY, String(id)) } catch { /* private mode */ }
}

// Every favorited tag gets its own Hall of Fame: favorite a tag in the tag
// manager and its board shows up here, on the page's current period.
export default function FavoriteTagHofs({ period, ago = 0, onMediaClick, onGalleryClick, onCreatorClick }) {
  const t = useT()
  const navigate = useNavigate()
  const { data: allTags = [], isPending } = useQuery({ queryKey: ['tags'], queryFn: () => tagsApi.list().then(r => r.data), staleTime: 300000 })
  const favorites = allTags.filter(x => x.is_favorite).sort((a, b) => (b.use_count || 0) - (a.use_count || 0))
  const [picked, setPicked] = useState(readPref)
  const active = favorites.find(x => x.id === picked) || favorites[0]
  const choose = (id) => { setPicked(id); savePref(id) }

  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-3 mb-5">
        <div className="flex items-center justify-center w-9 h-9 rounded-[10px]"
             style={{ background: 'color-mix(in srgb, var(--c-pink) 12%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-pink) 30%, transparent)' }}>
          <Heart size={17} style={{ color: 'var(--c-pink)' }} />
        </div>
        <div>
          <div className="text-[20px] font-bold text-[rgba(255,255,255,0.92)]">{t('Favorite tag Halls of Fame')}</div>
          <div className="text-[16px] text-[rgba(255,255,255,0.4)]">{t('Every tag you favorite gets its own Hall of Fame.')}</div>
        </div>
      </div>

      {isPending ? null : !favorites.length ? (
        <div className="rounded-[12px] p-8 flex items-center justify-between gap-4 flex-wrap"
             style={{ background: 'rgba(255,255,255,0.02)', border: '0.5px solid rgba(255,255,255,0.06)' }}>
          <span className="text-[16px] text-white/45">{t('Favorite a tag and it gets its own Hall of Fame here.')}</span>
          <button type="button" onClick={() => navigate('/tools/tags')}
                  className="px-4 py-2 rounded-[10px] text-[16px] font-semibold cursor-pointer"
                  style={{ background: 'color-mix(in srgb, var(--c-pink) 15%, transparent)', color: 'var(--c-pink-text)' }}>
            {t('Open tags')}
          </button>
        </div>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap mb-6">
            {favorites.map(x => {
              const on = active?.id === x.id
              return (
                <button key={x.id} type="button" onClick={() => choose(x.id)}
                        className="flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[16px] font-medium cursor-pointer"
                        style={{
                          background: on ? 'color-mix(in srgb, var(--c-pink) 22%, transparent)' : 'rgba(255,255,255,0.04)',
                          color: on ? 'var(--c-pink-text)' : 'rgba(255,255,255,0.65)',
                          border: `0.5px solid ${on ? 'color-mix(in srgb, var(--c-pink) 45%, transparent)' : 'rgba(255,255,255,0.08)'}`,
                        }}>
                  <Heart size={13} fill={on ? 'currentColor' : 'none'} /> {label(x.name)}
                </button>
              )
            })}
          </div>
          {active && (
            <TagHallOfFame key={active.id} bare period={period} ago={ago} initialTag={{ id: active.id, name: active.name }}
                           onMediaClick={onMediaClick} onGalleryClick={onGalleryClick} onCreatorClick={onCreatorClick} />
          )}
        </>
      )}
    </section>
  )
}
