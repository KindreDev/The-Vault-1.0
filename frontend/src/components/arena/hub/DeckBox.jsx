import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useT } from '../../../i18n'
import { artPosition, cardArt } from './media'

const cardCount = deck => (deck.slots || []).reduce((n, s) => n + s.count, 0)
const COVER_ROLES = new Set(['scene', 'cosplay', 'collab', 'gallery'])

// Fallback cover for a deck with no Leader yet: its highest-cost girl (ties: most copies).
export function coverCard(deck, byId) {
  let best = null
  for (const slot of deck.slots || []) {
    const card = byId[slot.card_id]
    if (!card || !COVER_ROLES.has(card.role) || !cardArt(card.face)) continue
    const score = (card.cost || 0) * 10 + (card.role === 'gallery' ? 0 : 5) + slot.count
    if (!best || score > best.score || (score === best.score && slot.card_id < best.card.card_id)) best = { card, score }
  }
  return best?.card || null
}

// A deck as a box (rules §4.3): tall like a real deck box, its Leader in the window. `strip` is the short version for side lists.
export function DeckBox({ deck, leader, cover, selected, onClick, extra, variant = 'tall', allowInvalid = false }) {
  const t = useT()
  const valid = deck.validation?.valid
  // The Leader is the cover; a deck with no Leader yet shows its best girl.
  const show = (cardArt(leader?.face) && leader) || cover
  const art = cardArt(show?.face)
  const badge = null
  const bg = art ? { backgroundImage: `url("${art}")`, backgroundPosition: artPosition(show?.face) } : undefined
  const count = cardCount(deck)
  if (variant === 'strip') {
    return (
      <button type="button" className={`ah-deckbox strip ah-tilt ${selected ? 'on' : ''} ${valid ? '' : 'bad'}`}
        onClick={onClick} disabled={!valid && !allowInvalid} data-tip={valid ? undefined : t('This deck needs fixing first')}>
        <span className="cover" style={bg}>
          {badge && <span className="leader-badge" style={{ backgroundImage: `url("${badge}")`, backgroundPosition: artPosition(leader.face) }} />}
          <span className="status">{valid ? <Check size={16} /> : <AlertTriangle size={16} />}</span>
        </span>
        <span className="label">
          <strong>{deck.name}</strong>
          <small>{valid ? (extra || t('{n} cards', { n: count })) : t('Needs fixing')}</small>
        </span>
      </button>
    )
  }
  return (
    <button type="button" className={`ah-deckbox tall ah-tilt ${selected ? 'on' : ''} ${valid ? '' : 'bad'}`}
      onClick={onClick} disabled={!valid && !allowInvalid} data-tip={valid ? undefined : t('This deck needs fixing first')} aria-pressed={selected}>
      <span className="edges" aria-hidden="true" />
      <span className="cover" style={bg}>
        {badge && <span className="leader-badge" style={{ backgroundImage: `url("${badge}")`, backgroundPosition: artPosition(leader.face) }} />}
        <span className="status">{valid ? <Check size={16} /> : <AlertTriangle size={16} />}</span>
        <span className="plate">
          <strong>{deck.name}</strong>
          <small>{valid ? (extra || t('{n} cards', { n: count })) : t('Needs fixing')}</small>
        </span>
      </span>
    </button>
  )
}

// Decks to pick from: one row of tall boxes you scroll sideways, the picked one
// raised, a shortcut to the deck builder at the end.
export function DeckShelf({ decks, byId = {}, value, onChange, onEditDecks, extras = {} }) {
  const t = useT()
  const row = useRef(null)
  const [ends, setEnds] = useState({ left: false, right: false })
  const readEnds = () => {
    const el = row.current
    if (!el) return
    setEnds({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 })
  }
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return undefined
    readEnds()
    const observer = new ResizeObserver(readEnds)
    observer.observe(el)
    return () => observer.disconnect()
  }, [decks.length])
  // Keep the picked deck in view (also after coming back to the tab).
  useEffect(() => {
    const el = row.current?.querySelector('.ah-deckbox.on')
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [value])
  const page = dir => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <div className="ah-deckrow-wrap">
      {ends.left && <button type="button" className="ah-deckrow-arrow left" onClick={() => page(-1)} aria-label={t('Previous decks')}><ChevronLeft size={26} /></button>}
      <div className="ah-deckrow" ref={row} onScroll={readEnds}>
        {decks.map(d => (
          <DeckBox key={d.id} deck={d} leader={byId[d.leader_card_id]} cover={coverCard(d, byId)} selected={value === d.id}
            extra={extras[d.id]} onClick={() => onChange(d.id)} />
        ))}
        {onEditDecks && (
          <button type="button" className="ah-deckbox tall new" onClick={onEditDecks}>
            <span className="cover"><Plus size={34} /><span className="plate"><strong>{t('Edit decks')}</strong><small>{t('Deck builder')}</small></span></span>
          </button>
        )}
        {!decks.length && <span className="arena-muted">{t('You have no decks yet.')}</span>}
      </div>
      {ends.right && <button type="button" className="ah-deckrow-arrow right" onClick={() => page(1)} aria-label={t('More decks')}><ChevronRight size={26} /></button>}
    </div>
  )
}
