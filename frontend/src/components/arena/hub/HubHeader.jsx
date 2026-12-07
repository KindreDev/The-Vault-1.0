import { useQuery } from '@tanstack/react-query'
import FocusToggle from '../board/FocusToggle'
import HowToPlay from '../board/HowToPlay'
import { Coins, Crown, Gift, GraduationCap, Swords, Trophy } from 'lucide-react'
import { useT } from '../../../i18n'
import { arenaApi, economyApi } from '../../../lib/api'
import { TierEmblem } from '../RankedTab'
import { useTick } from '../board/Portraits'

// The Arena's title bar: your record, your Ranked crest and your credits,
// like the top bar of a card game's main menu.
export default function HubHeader({ onRanked, onTutorial }) {
  const t = useT()
  const summary = useQuery({ queryKey: ['arena-summary'], queryFn: () => arenaApi.summary().then(r => r.data), staleTime: 30000 })
  const ranked = useQuery({ queryKey: ['arena-ranked-me'], queryFn: () => arenaApi.rankedMe().then(r => r.data), staleTime: 60000 })
  const balance = useQuery({ queryKey: ['economy-balance'], queryFn: () => economyApi.balance().then(r => r.data), staleTime: 30000 })
  const s = summary.data
  const m = ranked.data
  const featured = s?.featured
  const wins = useTick(s?.wins ?? 0, 900)
  const losses = useTick(s?.losses ?? 0, 900)
  const conquered = useTick(s?.conquered ?? 0, 900)
  const credits = useTick(balance.data?.vault_credits ?? 0, 1100)
  return (
    <header className="ah-header">
      <div className="ah-title">
        <span className="ah-crest"><Swords size={30} /></span>
        <h1>{t('Arena')}</h1>
      </div>
      <div className="ah-stats">
        <span className="ah-stat ah-help ah-focus"><FocusToggle /></span>
        <HowToPlay className="ah-stat ah-help" />
        {onTutorial && (
          <button type="button" className="ah-stat ah-help" onClick={onTutorial} data-tip={t('Tutorial match')} aria-label={t('Tutorial')}>
            <GraduationCap size={20} />
          </button>
        )}
        {featured && (
          <div className="ah-featured" data-tip={t('Spoils from your last win, live until {time}', { time: new Date(featured.until).toLocaleString() })}>
            {featured.cover && <img src={featured.cover} alt="" loading="lazy" decoding="async" />}
            <span><small><Gift size={16} /> {t('Featured spoils')}</small><b>{featured.name}</b></span>
          </div>
        )}
        <div className="ah-stat" data-tip={t('Your battle wins and losses')}>
          <Trophy size={20} />
          <span><b>{s ? `${wins}–${losses}` : '–'}</b><small>{t('Record')}</small></span>
        </div>
        <div className="ah-stat" data-tip={t('Girls you have beaten at least once')}>
          <Crown size={20} />
          <span><b>{s ? conquered : '–'}</b><small>{t('Conquered')}</small></span>
        </div>
        {m && (
          <button type="button" className="ah-stat ah-rank" onClick={onRanked} data-tip={t('Open Ranked')}>
            <TierEmblem tier={m.tier} size={40} />
            <span><b>{t(m.tier_name)}</b><small>{m.points} {t('RP')}</small></span>
          </button>
        )}
        <div className="ah-stat ah-gold" data-tip={t('Spend them in the card shop')}>
          <Coins size={20} />
          <span><b>{balance.data ? credits.toLocaleString() : '–'}</b><small>{t('Credits')}</small></span>
        </div>
      </div>
    </header>
  )
}
