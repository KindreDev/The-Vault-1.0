import { useLayoutEffect, useRef, useState } from 'react'
import { useT } from '../../../i18n'
import { Flame, Moon, Sparkles, Swords, Users } from 'lucide-react'
import BoardCard, { cardTitle } from './BoardCard'

const HAND_MAX = 150     // card width in the hand at 1080p and up
const HAND_MIN = 96

// Attack as printed on the card: one number, or hits × damage for a Collab.
function attackLabel(card) {
  const hits = card.attack_hits || []
  if (hits.length > 1) return `${hits.length}×${hits[0]}`
  return card.attack ?? hits[0] ?? null
}

// Performers on the board (rules §4.5): one row per side across the playmat,
// Composure bar under each card, Heated flame, warming-up pill. Your awake girls
// glow; click one, then her portrait or one of her girls. Damage floats over
// the card that took it; her attacker lunges before her content plays.
export function FieldRow({ side, state, faces, onHover, selected, onSelect, onTarget, width = 120,
  hidden = new Set(), perfFx = [], lunge = null, pick = null, ghosts = [] }) {
  const t = useT()
  const mine = side === 'you'
  const field = state[mine ? 'player' : 'her'].field.filter(sl => !hidden.has(sl.uid))
  // A flustered girl stays where she stood (composure 0) until she has burned away.
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (field.some(sl => sl.uid === g.uid)) continue
    field.splice(Math.min(Math.max(0, g.index), field.length), 0, { ...g.slot, composure: 0, ghost: g.burning ? 'burning' : 'hit' })
  }
  const slots = state.field_slots || 4
  const attackers = new Set(state.attackers || [])
  const targets = new Set(selected && !mine ? (state.targets?.performers || []) : [])
  return (
    <div className={`arena-field ${side}`} aria-label={mine ? t('Your board') : t('Her board')}>
      {field.slice(0, slots).map(slot => {
        const card = state.cards[slot.uid]
        if (!card) return null
        const atk = attackLabel(card)
        const awake = mine && attackers.has(slot.uid)
        const target = targets.has(slot.uid)
        const pct = slot.max ? Math.max(0, Math.min(100, (slot.composure / slot.max) * 100)) : 0
        // While a card is being played: the girls it can aim at are the only clicks.
        const picking = Boolean(pick?.uids?.has(slot.uid))
        const click = slot.ghost ? undefined : pick ? (picking ? () => pick.onPick(slot.uid) : undefined)
          : mine ? (awake ? () => onSelect(selected === slot.uid ? null : slot.uid) : undefined)
            : (target ? () => onTarget(slot.uid) : undefined)
        const pops = perfFx.filter(p => p.uid === slot.uid)
        return (
          <button key={slot.uid} type="button" data-uid={slot.uid} aria-disabled={!click} onClick={click}
            className={`arena-slot filled ${slot.ghost ? `leaving ${slot.ghost}` : ''} ${slot.ready ? '' : 'warming'} ${awake ? 'awake' : ''} ${selected === slot.uid ? 'selected' : ''} ${target || picking ? 'target' : ''} ${slot.heated ? 'heated' : ''} ${lunge === slot.uid ? (mine ? 'lunge-up' : 'lunge') : ''}`}
            aria-label={picking ? t('Aim at this card') : awake ? t('Attack with this girl') : target ? t('Attack this girl') : cardTitle(card, faces)}>
            <BoardCard card={card} faces={faces} width={width} onHover={onHover} />
            {atk != null && <span className="atk" data-tip={t('Attack')}><Swords size={15} />{atk}</span>}
            {slot.ghost === 'burning' && <b className="fluster-stamp">{t('Flustered')}</b>}
            {!slot.ready && !slot.ghost && <span className="warm"><Moon size={15} /> {t('Warming up')}</span>}
            {slot.tied_now && <span className="warm status">{t('Tied up')}</span>}
            {slot.heated && <span className="heat" data-tip={t('Heated: next attack ×1.5')}><Flame size={16} /></span>}
            <span className="comp" data-tip={t('Composure')}>
              <b style={{ width: `${pct}%` }} /><em>{Math.max(0, slot.composure)} / {slot.max}</em>
            </span>
            {pops.map(p => <span key={p.id} className={`perf-pop ${p.source}`}>−{p.amount}</span>)}
          </button>
        )
      })}
    </div>
  )
}

// The player's hand along the bottom edge: a curved fan of big cards. Hovering
// lifts the card and zooms it (CardZoom); new cards are dealt in from the deck.
export function HandFan({ state, faces, onPlay, onHover, disabled, active = null }) {
  const t = useT()
  const playable = new Set(state.playable)
  const count = state.player.hand.length
  const energy = state.player.energy
  // Card size follows the row height; the fan tightens to the row width.
  const ref = useRef(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const read = r => setBox({ w: r.width, h: r.height })
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect))
    observer.observe(element)
    read(element.getBoundingClientRect())
    return () => observer.disconnect()
  }, [])
  // The card you clicked lifts and glows at once: the server and her answer can take seconds.
  const [sent, setSent] = useState(null)
  const hand = state.player.hand
  if (sent && !hand.includes(sent)) setSent(null)
  const width = Math.max(HAND_MIN, Math.min(HAND_MAX, Math.floor((box.h - 6) / 1.5) || HAND_MAX))
  // Leave room for the fan's tilt and the lift, so edge cards never touch the panels beside the hand.
  const room = box.w - 64
  const overlap = count > 1 && box.w ? Math.min(10, Math.floor((room - count * width) / (count - 1))) : 10
  return (
    <div ref={ref} className="arena-hand" aria-label={t('Your hand')}
      style={{ '--arena-overlap': `${Math.max(-width + 30, overlap)}px`, '--hand-w': `${width}px` }}>
      {hand.map((uid, i) => {
        const card = state.cards[uid]
        const ok = !disabled && playable.has(uid)
        const counter = card.kind !== 'performer' && (card.effects || []).some(e => e.id === 'counter')
        const k = i - (count - 1) / 2
        return (
          <button key={uid} type="button" data-uid={uid} className={`arena-hand-card ${ok ? '' : 'unplayable'} ${sent === uid || active === uid ? 'sent' : ''}`}
            style={{ '--k': k, '--arc': `${Math.round(k * k * 5)}px`, '--deal': `${Math.min(i, 8) * 70}ms` }}
            onClick={() => {
              if (!ok) return
              const sending = onPlay(uid)            // undefined while you still pick a target
              if (sending) { setSent(uid); Promise.resolve(sending).finally(() => setTimeout(() => setSent(s => (s === uid ? null : s)), 8000)) }
            }} aria-label={ok ? t('Play this card') : t('Not enough energy or no free slot')}
            onMouseEnter={e => onHover?.(card, e.currentTarget.getBoundingClientRect(), true)} onMouseLeave={() => onHover?.(null)}>
            <span className="lift">
              <span className={`cost ${card.cost > energy ? 'poor' : ''}`}>{card.cost}</span>
              <span className={`kind ${card.kind === 'performer' ? 'performer' : 'spell'}`}
                data-tip={card.kind === 'performer' ? t('Girl: stays on the board') : t('Skill: acts once')}>
                {card.kind === 'performer' ? <Users size={14} /> : <Sparkles size={14} />}
              </span>
              <BoardCard card={card} faces={faces} width={width} />
              {counter && <span className="counter-tag" data-tip={t('Plays during her attack, not on your turn')}>{t('Counter')}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
