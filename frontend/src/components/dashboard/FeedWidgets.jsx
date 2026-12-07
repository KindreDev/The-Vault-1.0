import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  CalendarClock, Clapperboard, Compass, Flame, Hash, HeartCrack, Hourglass, Shuffle, Sparkles, Star, UserX, Waves,
} from 'lucide-react'
import { dashboardApi } from '../../lib/api'
import { useVaultStore } from '../../store/vault'
import { useT } from '../../i18n'
import { FeedBody, FeedCard, HeaderButton, Segmented, SectionHeader } from './dashParts'

const fetchCount = (cols, rows) => Math.min(60, Math.max(12, Math.ceil((cols * rows) / 6) * 6))

function yearsAgo(year, t) {
  const n = new Date().getFullYear() - year
  return n <= 1 ? t('1 year ago · {year}', { year }) : t('{n} years ago · {year}', { n, year })
}

function shortDate(iso, locale) {
  if (!iso) return null
  const d = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`)
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })
}

// One Dashboard feed row: header, optional reshuffle, cards in `rows` rows.
function Feed({ path, icon, iconColor, title, shuffle, select = d => d, sub, badge, emptyText, browse, extraHeader,
                cols, rows, onContextMenu }) {
  const t = useT()
  const navigate = useNavigate()
  const [seed, setSeed] = useState(0)
  const limit = fetchCount(cols, rows)
  const query = useQuery({
    queryKey: ['dashboard-widget', path, seed, limit],
    queryFn: () => dashboardApi.widget(path, shuffle ? { seed, limit } : { limit }).then(r => r.data),
    staleTime: 300000,
  })
  const data = query.data
  const items = data ? select(data) : []
  return (
    <div>
      <SectionHeader icon={icon} iconColor={iconColor} title={typeof title === 'function' ? title(data) : title}
                     action={<>
                       {shuffle && <HeaderButton icon={Shuffle} onClick={() => setSeed(Math.floor(Math.random() * 1e6) + 1)}>{t('Shuffle')}</HeaderButton>}
                       {browse && <HeaderButton onClick={() => navigate(typeof browse === 'function' ? browse(data) : browse)}>{t('browse all')}</HeaderButton>}
                     </>}>
        {extraHeader?.(data)}
      </SectionHeader>
      <FeedBody query={query} items={items} cols={cols} rows={rows} emptyText={emptyText}
                renderItem={item => (
                  <FeedCard key={`${item.kind}-${item.id}`} item={item} onContextMenu={onContextMenu}
                            sub={sub?.(item, data)} badge={badge?.(item, data)} />
                )} />
    </div>
  )
}

export function OnThisDayWidget(props) {
  const t = useT()
  return <Feed {...props} path="on-this-day" icon={CalendarClock} iconColor="var(--c-amber)" shuffle
               title={d => d?.mode === 'month' ? t('This month, years ago') : t('On this day')}
               select={d => d.items} sub={item => yearsAgo(item.year, t)}
               emptyText={t('Nothing from this day in earlier years.')} />
}

export function ForgottenFavoritesWidget(props) {
  const t = useT()
  const locale = useVaultStore(s => s.locale)
  return <Feed {...props} path="forgotten-favorites" icon={HeartCrack} iconColor="var(--c-pink)" shuffle
               title={t('Forgotten favorites')}
               sub={item => item.last_viewed_at
                 ? t('Last opened {date}', { date: shortDate(item.last_viewed_at, locale) })
                 : item.cum_count === 1 ? t('1 cum')
                 : item.cum_count > 1 ? t('{count} cums', { count: item.cum_count })
                 : item.gallery_name}
               badge={item => (item.rating >= 9 ? `★ ${item.rating}` : null)}
               emptyText={t('No forgotten favorites. You keep coming back to all of them.')} />
}

export function UnfinishedGalleriesWidget(props) {
  const t = useT()
  return <Feed {...props} path="unfinished-galleries" icon={Hourglass} iconColor="var(--c-accent)"
               title={t('Unfinished galleries')}
               sub={item => t('{seen} of {total} seen', { seen: item.seen, total: item.total })}
               emptyText={t('No unfinished galleries.')} />
}

export function NeverTouchedWidget(props) {
  const t = useT()
  return <Feed {...props} path="never-touched" icon={Compass} iconColor="var(--c-green)" shuffle browse="/galleries?sort=view_count&dir=asc"
               title={t('Never touched')}
               sub={item => `${t('{count} photos', { count: item.image_count })}${item.creator_name ? ' · ' + item.creator_name : ''}`}
               emptyText={t('You have opened every gallery.')} />
}

export function TagOfTheDayWidget(props) {
  const t = useT()
  return <Feed {...props} path="tag-of-the-day" icon={Hash} iconColor="var(--c-pink)" shuffle
               title={t('Tag of the day')} select={d => d.items}
               browse={d => (d?.tag ? `/images?tag=${encodeURIComponent(d.tag.name)}` : '/images')}
               extraHeader={d => d?.tag && (
                 <span className="px-3 py-0.5 rounded-full text-[16px] font-medium"
                       style={{ background: 'color-mix(in srgb, var(--c-pink) 16%, transparent)', color: 'var(--c-pink-text)' }}>
                   {d.tag.name.replaceAll('_', ' ')}{d.tag.lift ? ` · ${d.tag.lift}×` : ''}
                 </span>
               )}
               emptyText={t('Tag of the day appears once files are tagged.')} />
}

export function NewFromFavoritesWidget(props) {
  const t = useT()
  const locale = useVaultStore(s => s.locale)
  return <Feed {...props} path="new-from-favorites" icon={Sparkles} iconColor="var(--c-amber)" browse="/creators?fav=1"
               title={t('New from favorites')}
               sub={item => `${item.creator_name || ''}${item.created_at ? ' · ' + shortDate(item.created_at, locale) : ''}`}
               emptyText={t('Favorite some creators and their new galleries show up here.')} />
}

export function NeglectedCreatorsWidget(props) {
  const t = useT()
  const locale = useVaultStore(s => s.locale)
  return <Feed {...props} path="neglected-creators" icon={UserX} iconColor="var(--c-accent)" browse="/creators?sort=last_viewed&dir=asc"
               title={t('Neglected creators')}
               sub={item => item.last_viewed_at
                 ? t('{files} files · last {date}', { files: item.files.toLocaleString(), date: shortDate(item.last_viewed_at, locale) })
                 : t('{files} files · never opened', { files: item.files.toLocaleString() })}
               emptyText={t('No neglected creators.')} />
}

export function RecentlyRatedWidget(props) {
  const t = useT()
  return <Feed {...props} path="recently-rated" icon={Star} iconColor="var(--c-amber)" title={t('Recently rated')}
               badge={item => `★ ${item.rating}`}
               sub={item => (item.kind === 'gallery' ? item.creator_name || t('Gallery') : item.gallery_name)}
               emptyText={t('Rate something and it shows up here.')} />
}

export function UnplayedScriptedWidget(props) {
  const t = useT()
  return <Feed {...props} path="unplayed-scripted-videos" icon={Clapperboard} iconColor="var(--c-pink)" shuffle browse="/videos?scripted=1&sort=view_count&dir=asc"
               title={t('Unplayed scripted videos')}
               emptyText={t('You have played every scripted video.')} />
}

export function TopFunscriptsWidget(props) {
  const t = useT()
  const [tab, setTab] = useState('videos')
  const toggle = <Segmented label={t('Top funscripts')} value={tab} onChange={setTab}
                            options={[{ value: 'videos', label: t('Videos') }, { value: 'scripts', label: t('Scripts') }]} />
  return tab === 'videos'
    ? <Feed key="videos" {...props} path="top-scripted-videos" icon={Flame} iconColor="var(--c-pink)" browse="/videos?scripted=1&sort=cum_count"
            title={t('Top funscripts')} extraHeader={() => toggle}
            sub={item => [item.cum_count && (item.cum_count === 1 ? t('1 cum') : t('{count} cums', { count: item.cum_count })),
                          item.edge_count && (item.edge_count === 1 ? t('1 edge') : t('{count} edges', { count: item.edge_count }))]
                          .filter(Boolean).join(' · ') || item.gallery_name}
            emptyText={t('Goon to a scripted video and it ranks here.')} />
    : <Feed key="scripts" {...props} path="top-scripts" icon={Waves} iconColor="var(--c-pink)" browse="/funscripts"
            title={t('Top funscripts')} extraHeader={() => toggle}
            sub={item => (item.play_count ? t('{count} plays', { count: item.play_count }) : item.rating ? `★ ${item.rating}` : t('Favorite'))}
            emptyText={t('Play some funscripts and the most played show up here.')} />
}

export const FEED_WIDGETS = {
  on_this_day: OnThisDayWidget,
  forgotten: ForgottenFavoritesWidget,
  unfinished: UnfinishedGalleriesWidget,
  never_touched: NeverTouchedWidget,
  tag_of_day: TagOfTheDayWidget,
  new_from_favs: NewFromFavoritesWidget,
  neglected_creators: NeglectedCreatorsWidget,
  recently_rated: RecentlyRatedWidget,
  unplayed_scripted: UnplayedScriptedWidget,
  top_funscripts: TopFunscriptsWidget,
}
