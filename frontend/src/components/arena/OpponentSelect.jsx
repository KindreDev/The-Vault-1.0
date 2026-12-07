import { useEffect, useMemo, useRef, useState } from 'react'
import { Crown, Lock, Search, Ticket, Trophy } from 'lucide-react'
import { useT } from '../../i18n'
import Spotlight from './hub/Spotlight'
import { avatarThumb } from './hub/media'

const FILTERS = ['all', 'conquered', 'unconquered', 'ticket']
const SORTS = ['rank', 'name', 'wins', 'fought']
const PAGE = 60

const SORTERS = {
  rank: null,   // the server already sends Hall of Fame order
  name: (a, b) => a.name.localeCompare(b.name),
  wins: (a, b) => b.wins - a.wins || a.losses - b.losses,
  fought: (a, b) => (b.wins + b.losses) - (a.wins + a.losses),
}

// Fighting-game creator select (rules §10.9): a roster of portraits and a big
// spotlight on the one you picked. Click to look, Fight (or double-click) to go.
let lastPicked = null

export default function OpponentSelect({ opponents, prefs, byId, onFight, onSetup }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('rank')
  const [shown, setShown] = useState(PAGE)
  // Remembered for the session, so after a match the spotlight is still on her.
  const [selectedId, setSelectedNow] = useState(() => lastPicked)
  const setSelectedId = id => { lastPicked = id; setSelectedNow(id) }
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out = opponents.filter(o => (!q || o.name.toLowerCase().includes(q))
      && (filter === 'all' || (filter === 'conquered' && o.conquered) || (filter === 'unconquered' && !o.conquered)
        || (filter === 'ticket' && o.hof_ticket)))
    return SORTERS[sort] ? [...out].sort(SORTERS[sort]) : out
  }, [opponents, query, filter, sort])
  const selected = opponents.find(o => o.id === selectedId) || list.find(o => o.fightable && !o.denied_until) || list[0]

  // Portraits are drawn in pages; the next page loads as the roster scrolls.
  const more = useRef(null)
  useEffect(() => { setShown(PAGE) }, [query, filter, sort])
  useEffect(() => {
    const element = more.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setShown(n => n + PAGE) }, { rootMargin: '800px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [shown, list.length])

  const labels = { all: t('All'), conquered: t('Conquered'), unconquered: t('Not conquered'), ticket: t('Have her HOF card') }
  const sortLabels = { rank: t('Rank'), name: t('Name'), wins: t('Wins'), fought: t('Most fought') }
  return (
    <div className="ah-battles">
      <Spotlight opponent={selected} prefs={prefs} byId={byId}
        onFight={o => { setSelectedId(o.id); onFight(o) }} onSetup={o => { setSelectedId(o.id); onSetup(o) }} />
      <section className="ah-roster">
        <div className="ah-toolbar">
          <label className="ah-search">
            <Search size={18} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search creators and characters')} />
          </label>
          <div className="ah-seg">
            {FILTERS.map(f => <button key={f} type="button" className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{labels[f]}</button>)}
          </div>
          <div className="ah-seg">
            {SORTS.map(s => <button key={s} type="button" className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>{sortLabels[s]}</button>)}
          </div>
          <span className="ah-count" data-tip={t('Girls without enough cards for a deck are shown but can’t be fought yet')}>
            {t('{ready} of {n} ready', { ready: list.filter(o => o.fightable).length, n: list.length })}</span>
        </div>
        {!list.length && <div className="arena-empty">{t('Nobody matches that.')}</div>}
        <div className="ah-grid">
          {list.slice(0, shown).map(o => {
            const blocked = !o.fightable || !!o.denied_until
            return (
              <button key={o.id} type="button" onClick={() => setSelectedId(o.id)} onDoubleClick={() => !blocked && prefs.deckId && onFight(o)}
                className={`ah-tile ah-tilt ${selected?.id === o.id ? 'on' : ''} ${blocked ? 'blocked' : ''} ${o.conquered ? 'gold' : ''}`}
                data-tip={o.denied_until ? t('She denied you. No rematch until {time}', { time: new Date(o.denied_until).toLocaleTimeString() })
                  : o.fightable ? undefined : t('Not enough cards for a deck yet')}>
                {o.avatar ? <img src={avatarThumb(o.avatar, 400)} alt="" loading="lazy" decoding="async" onError={e => { e.currentTarget.style.display = 'none' }} /> : <span className="ph" />}
                {o.hof_rank && <span className="rank">#{o.hof_rank}</span>}
                <span className="icons">
                  {o.crowns > 0 && <span data-tip={t('Crowns')}><Crown size={17} />{o.crowns}</span>}
                  {o.conquered && <span data-tip={t('Conquered')}><Trophy size={17} /></span>}
                  {o.hof_ticket && <span data-tip={t('You own her HOF card')}><Ticket size={17} /></span>}
                  {o.denied_until && <span data-tip={t('Denied')}><Lock size={17} /></span>}
                </span>
                <span className="name">{o.name}</span>
              </button>
            )
          })}
        </div>
        {shown < list.length && <div ref={more} className="ah-more" />}
      </section>
    </div>
  )
}
