import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, Film, Gem, Heart, Images, Search, Shirt, Star, Users } from 'lucide-react'
import { useT } from '../../../i18n'
import LazyFace from './LazyFace'
import { lightFace } from '../hub/media'
import { cardLabel } from '../cardNames'
import SortMenu from './SortMenu'
import { RARITY_OF_COST, copiesIn, goonScore, maxCopies } from './deckMath'

const PAGE = 48
const ROLES = [
  { id: 'all', label: 'All', icon: Gem },
  { id: 'scene', label: 'Scene', icon: Film }, { id: 'gallery', label: 'Gallery', icon: Images },
  { id: 'cosplay', label: 'Cosplay', icon: Shirt }, { id: 'collab', label: 'Collab', icon: Users },
  { id: 'hof', label: 'HOF', icon: Star }, { id: 'bond', label: 'Bond', icon: Heart }, { id: 'leader', label: 'Leader', icon: Crown },
]
const ROLE_TIPS = {
  all: 'Every card that can go in a deck',
  scene: 'A girl who stays on the board. Some flip into Skills each match',
  gallery: 'Skill: a photo dump that hits once',
  cosplay: 'A girl. Hits harder when her creator is in play',
  collab: 'A girl who hits once per creator in it',
  hof: 'Skill with powers: Assist, Last Stand, Crown Clash',
  bond: 'Up to 3 per deck. Never drawn: each gives a bonus all match',
  leader: 'One per deck. Click one to make her the Leader',
}
const SPICES = ['Safe', 'Suggestive', 'Explicit', 'Hardcore']
const RARITY_RANK = { C: 0, R: 1, SR: 2, UR: 3, SPR: 4 }
const DECK_ROLES = new Set(['scene', 'gallery', 'cosplay', 'collab', 'hof'])

// One card in the grid. Memoized: adding a card re-renders only the tiles whose count changed.
const CardTile = memo(function CardTile({ card, face, n, cap, onAdd, onHover }) {
  const t = useT()
  const full = n >= cap
  return (
    <button type="button" draggable={!full} className={`db-card ${full ? 'full' : ''} ${n > 0 ? 'picked' : ''}`} onClick={() => onAdd(card)}
      onDragStart={e => { e.dataTransfer.setData('text/x-card', String(card.card_id)); e.dataTransfer.effectAllowed = 'copy'; onHover(null) }}
      onMouseEnter={e => onHover(card, e.currentTarget.getBoundingClientRect())} onMouseLeave={() => onHover(null)}>
      {card.role !== 'leader' && card.role !== 'bond' && <span className={`cost r-${card.rarity}`}>{card.cost}</span>}
      {n > 0 && <span className="in">{card.role === 'leader' ? t('Leader') : `${n}/${cap}`}</span>}
      <LazyFace face={face} width={168} />
      <span className="meta">{card.rarity} · ×{card.owned}</span>
    </button>
  )
})

function sorter(sort) {
  const name = c => cardLabel(c, c.face).toLowerCase()
  return {
    cost: (a, b) => a.cost - b.cost || name(a).localeCompare(name(b)),
    gooned: (a, b) => goonScore(b) - goonScore(a) || b.cost - a.cost,
    rarity: (a, b) => RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity] || name(a).localeCompare(name(b)),
    name: (a, b) => name(a).localeCompare(name(b)),
    newest: (a, b) => b.card_id - a.card_id,
  }[sort]
}

// Top half of the editor: your cards, filtered and sorted. Click or drag a card
// down to add it; drop a deck card here to take it out.
export default function CollectionPane({ collection, draft, onAdd, onRemove, onHover, loading }) {
  const t = useT()
  const [role, setRole] = useState('all')
  const [cost, setCost] = useState(null)
  const [spice, setSpice] = useState(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('cost')
  const [over, setOver] = useState(false)

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase()
    return collection.filter(c => (cost == null || c.cost === cost) && (!spice || c.spice === spice)
      && (!q || [c.face?.display_name, c.face?.gallery_name, c.face?.creator_name, ...(c.text || []), c.relic?.text, c.passive]
        .filter(Boolean).join(' ').toLowerCase().includes(q)))
  }, [collection, cost, spice, query])
  const counts = useMemo(() => {
    const m = { all: 0 }
    for (const c of matching) { m[c.role] = (m[c.role] || 0) + 1; if (DECK_ROLES.has(c.role)) m.all += 1 }
    return m
  }, [matching])
  const visible = useMemo(() => {
    const list = matching.filter(c => (role === 'all' ? DECK_ROLES.has(c.role) : c.role === role))
    return list.sort(sorter(sort))
  }, [matching, role, sort])

  // Card faces are heavy: small art, drawn 60 at a time as the grid scrolls.
  const faces = useMemo(() => new Map(visible.map(c => [c.card_id, lightFace(c.face)])), [visible])
  const [limit, setLimit] = useState(PAGE)
  const more = useRef(null)
  useEffect(() => { setLimit(PAGE) }, [role, cost, spice, query, sort])
  useEffect(() => {
    const el = more.current
    if (!el) return undefined
    const observer = new IntersectionObserver(([e]) => { if (e.isIntersecting) setLimit(n => n + PAGE) }, { rootMargin: '600px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [limit, visible.length])

  const inDeck = c => (c.role === 'leader' ? (draft.leader_card_id === c.card_id ? 1 : 0)
    : c.role === 'bond' ? (draft.relic_card_ids.includes(c.card_id) ? 1 : 0) : copiesIn(draft, c.card_id))
  const cap = c => (c.role === 'leader' || c.role === 'bond' ? 1 : Math.min(c.owned, maxCopies(c)))
  const drop = e => {
    e.preventDefault()
    setOver(false)
    const id = Number(e.dataTransfer.getData('text/x-deck-card'))
    const card = collection.find(c => c.card_id === id)
    if (card) onRemove(card)
  }

  return (
    <section className={`db-coll ${over ? 'drop' : ''}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('text/x-deck-card')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) }} onDrop={drop}>
      <div className="db-filters">
        <div className="db-roles">
          {ROLES.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className={role === id ? 'on' : ''} onClick={() => setRole(id)} data-tip={t(ROLE_TIPS[id])}>
              <Icon size={17} /> {t(label)} <small>{counts[id] || 0}</small>
            </button>
          ))}
        </div>
        <div className="db-filter-row">
          <div className="db-costs" aria-label={t('Cost')}>
            {[1, 2, 3, 4, 5].map(c => (
              <button key={c} type="button" className={`r-${RARITY_OF_COST[c]} ${cost === c ? 'on' : ''}`} onClick={() => setCost(cost === c ? null : c)}
                data-tip={t('Cost {n} · {r} cards', { n: c, r: RARITY_OF_COST[c] })}>{c}</button>
            ))}
          </div>
          <div className="ah-seg">
            {SPICES.map(s => <button key={s} type="button" className={spice === s ? 'on' : ''} onClick={() => setSpice(spice === s ? null : s)}>{t(s)}</button>)}
          </div>
          <SortMenu value={sort} onChange={setSort} />
          <label className="ah-search">
            <Search size={18} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Name or text, like Eager')} />
          </label>
        </div>
      </div>
      <div className="db-grid-scroll">
        {loading && <div className="arena-empty">{t('Loading your cards…')}</div>}
        {!loading && !visible.length && <div className="arena-empty">{query || cost || spice ? t('Nothing here matches.') : t('You own no cards of this type yet.')}</div>}
        <div className="db-grid">
          {visible.slice(0, limit).map(card => {
            const n = inDeck(card)
            return <CardTile key={card.card_id} card={card} face={faces.get(card.card_id)} n={n} cap={cap(card)} onAdd={onAdd} onHover={onHover} />
          })}
        </div>
        {visible.length > limit && <div ref={more} className="ah-more" />}
      </div>
    </section>
  )
}
