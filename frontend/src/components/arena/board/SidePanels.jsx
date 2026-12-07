import { Crown } from 'lucide-react'
import { useT } from '../../../i18n'
import BoardCard from './BoardCard'

const STYLE_LABEL = { vigor: 'Vigor', fierce: 'Fierce', guard: 'Guard', tease: 'Tease' }

// A Leader as a small card tucked against its owner's portrait (hers behind
// her portrait, yours beside your avatar). Hovering zooms it (CardZoom).
export function LeaderMini({ side, state, faces, onHover, width = 92 }) {
  const t = useT()
  const s = side === 'her' ? state.her : state.player
  const card = s.leader ? state.cards[s.leader] : null
  if (!card) return null
  return (
    <div className={`arena-leader-mini ${side}`} data-tip={side === 'her' ? t('Her Leader') : t('Your Leader')}>
      {s.leader_style && <span className="style"><Crown size={14} /> {t(STYLE_LABEL[s.leader_style] || s.leader_style)}</span>}
      <BoardCard card={card} faces={faces} width={width} onHover={onHover} />
    </div>
  )
}

// One side's deck and discard pile, sitting on the playmat's right edge
// (hers at the top corner, yours at the bottom corner).
export function Piles({ side, state, faces, onHover }) {
  const t = useT()
  const s = side === 'her' ? state.her : state.player
  const top = s.discard.length ? state.cards[s.discard[s.discard.length - 1]] : null
  return (
    <div className={`arena-matpile ${side}`}>
      <div className="arena-deck-stack" data-tip={t('{n} cards left in the deck', { n: s.deck_count })}
        style={{ '--depth': Math.min(6, Math.ceil(s.deck_count / 4)) }}>
        <div className="arena-cardback" />
        <b>{s.deck_count}</b>
      </div>
      <div className="arena-discard" data-tip={t('{n} cards in the discard pile', { n: s.discard.length })}>
        {top ? <BoardCard card={top} faces={faces} width={56} onHover={onHover} /> : <div className="none" />}
        <b>{s.discard.length}</b>
      </div>
    </div>
  )
}
