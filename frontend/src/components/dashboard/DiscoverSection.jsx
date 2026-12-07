import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Shuffle } from 'lucide-react'
import { creatorsApi, galleriesApi, imagesApi, insightsApi } from '../../lib/api'
import { useT } from '../../i18n'
import { FeedBody, FeedCard, HeaderButton, RowsToggle, SectionHeader } from './dashParts'

export const DISCOVER_TABS = [
  { key: 'foryou',    label: 'For you',     color: 'var(--c-pink)' },
  { key: 'gems',      label: 'Hidden gems', color: 'var(--c-amber)' },
  { key: 'galleries', label: 'Galleries',   color: 'var(--c-accent)' },
  { key: 'photos',    label: 'Photos',      color: 'var(--c-pink)' },
  { key: 'videos',    label: 'Videos',      color: 'var(--c-accent)' },
  { key: 'creators',  label: 'Creators',    color: 'var(--c-amber)' },
]

// Each tab opens its full list in the matching order: gems → least viewed
// galleries first (never opened on top), the random tabs → that list shuffled.
const BROWSE = {
  gems:      '/galleries?sort=view_count&dir=asc',
  galleries: '/galleries?sort=random',
  photos:    '/images?sort=random',
  videos:    '/videos?sort=random',
  creators:  '/creators?sort=random',
}

// Random lists load in steps of 12 so a window resize rarely refetches.
const fetchCount = (cols, rows) => Math.max(24, Math.ceil((cols * rows) / 12) * 12)

// Discover: taste picks and random rolls. Each tab loads only when opened, and
// the tab you leave it on is remembered as the one it opens with.
export default function DiscoverSection({ cols, rows = 1, tab: savedTab, editing = false, onRowsChange, onTabChange, onContextMenu }) {
  const t = useT()
  const navigate = useNavigate()
  const [tab, setTabState] = useState(DISCOVER_TABS.some(x => x.key === savedTab) ? savedTab : 'galleries')
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e6))
  const count = fetchCount(cols, rows)
  const active = DISCOVER_TABS.find(x => x.key === tab)
  const setTab = (key) => { setTabState(key); onTabChange?.(key) }

  const queries = {
    foryou: useQuery({
      queryKey: ['insights', 'for-you', seed, count],
      queryFn: () => insightsApi.forYou(count, seed).then(r => r.data),
      enabled: tab === 'foryou', staleTime: 600000,
    }),
    gems: useQuery({
      queryKey: ['insights', 'hidden-gems', count],
      queryFn: () => insightsApi.hiddenGems(count).then(r => r.data),
      enabled: tab === 'gems', staleTime: 600000,
    }),
    galleries: useQuery({ queryKey: ['random-galleries', count], queryFn: () => galleriesApi.randomPicks(count).then(r => r.data), enabled: tab === 'galleries' }),
    photos:    useQuery({ queryKey: ['random-images', count],    queryFn: () => imagesApi.randomPicks(count).then(r => r.data),     enabled: tab === 'photos' }),
    videos:    useQuery({ queryKey: ['random-videos', count],    queryFn: () => imagesApi.randomVideos(count).then(r => r.data),    enabled: tab === 'videos' }),
    creators:  useQuery({ queryKey: ['random-creators', count],  queryFn: () => creatorsApi.randomPicks(count).then(r => r.data),   enabled: tab === 'creators' }),
  }
  const query = queries[tab]
  const items = (query.data ?? []).map(item => {
    if (tab === 'gems' || tab === 'galleries') return { ...item, kind: 'gallery' }
    if (tab === 'creators') return { ...item, kind: 'creator' }
    return { ...item, kind: item.is_video || tab === 'videos' ? 'video' : 'image' }
  })

  const subFor = (item) => {
    if (tab === 'gems') return t('{count} files', { count: item.files })
    if (tab === 'galleries') return `${t('{count} photos', { count: item.image_count })}${item.creator_name ? ' · ' + item.creator_name : ''}`
    if (tab === 'creators') return t(item.creator_type || 'custom')
    return item.gallery_name
  }

  return (
    <div>
      <SectionHeader icon={Shuffle} iconColor={active.color} title={t('Discover')}
                     action={<>
                       {/* In edit mode the section toolbar has the rows toggle instead. */}
                       {!editing && <RowsToggle value={rows} onChange={onRowsChange} />}
                       {tab === 'foryou'
                         ? <HeaderButton icon={Shuffle} onClick={() => setSeed(Math.floor(Math.random() * 1e6))}>{t('More picks')}</HeaderButton>
                         : <HeaderButton onClick={() => navigate(BROWSE[tab])}>{t('browse all')}</HeaderButton>}
                     </>}>
        <div className="flex items-center gap-1 flex-wrap">
          {DISCOVER_TABS.map(x => (
            <button key={x.key} type="button" onClick={() => setTab(x.key)}
                    className="px-2.5 py-0.5 rounded-full text-[16px] cursor-pointer transition-all"
                    style={{
                      background: tab === x.key ? `color-mix(in srgb, ${x.color} 14%, transparent)` : 'transparent',
                      color: tab === x.key ? x.color : 'rgba(255,255,255,0.4)',
                      border: `0.5px solid ${tab === x.key ? `color-mix(in srgb, ${x.color} 35%, transparent)` : 'transparent'}`,
                    }}>
              {t(x.label)}
            </button>
          ))}
        </div>
      </SectionHeader>
      <FeedBody query={query} items={items} cols={cols} rows={rows}
                emptyText={tab === 'foryou'
                  ? t('Picks appear once your taste profile has a few cums, edges or ratings to learn from.')
                  : tab === 'gems' ? t('No unopened galleries match your taste yet.') : t('Nothing here yet.')}
                renderItem={item => <FeedCard key={`${item.kind}-${item.id}`} item={item} sub={subFor(item)} onContextMenu={onContextMenu}
                                              badge={tab === 'gems' ? t('{pct}% your taste', { pct: item.match_pct ?? 0 }) : undefined} />} />
    </div>
  )
}
