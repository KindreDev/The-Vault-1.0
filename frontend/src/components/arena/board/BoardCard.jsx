import { cardLabel } from '../cardNames'
import { cardArt, lightFace } from '../hub/media'
import TCGV2CardFace from '../../tcg-v2/TCGV2CardFace'

// Action-flipped Scenes get a colored band (rules §10.5).
const ACTION_BAND = { calm: 'CALM', shift: 'SHIFT', dare: 'DARE', overdrive: 'OVERDRIVE' }

// Her catalogue cards are often unowned, so their TCG face was never prepared
// (the face resolver returns nothing). Show the card's own picture in a rarity
// frame instead of an empty 0 px box.
function FallbackFace({ card, face, width }) {
  const file = card.files?.[0]
  const src = file ? (file.thumb || file.stage || file.url) : (face?.image_url || null)
  return (
    <div className={`arena-fallback-face r-${card.rarity}`} style={{ width }}>
      {src && <img src={src} alt="" draggable={false} loading="lazy" />}
      <span className="rar">{card.rarity}</span>
      <span className="name">{cardTitle(card, { [String(card.card_id)]: face })}</span>
    </div>
  )
}

// A face whose picture layer came back empty (her unowned cards, sometimes) would
// draw as a dark frame: those use the fallback with the card's own picture.
function blankFace(face) {
  return Object.keys(face).some(k => k.endsWith('_visual') && face[k]) && !cardArt(face)
}

// One Arena card on the board: the real TCG V2 face, resting effects only
// unless it is hovered or played (rules §10.1).
export default function BoardCard({ card, faces, width = 110, effects = false, onHover }) {
  const face = card ? faces[String(card.card_id)] : null
  if (!card) return <div style={{ width, aspectRatio: '2 / 3', borderRadius: 8, background: 'var(--c-card)' }} />
  return (
    <div className="arena-card-wrap" onMouseEnter={e => onHover?.(card, e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => onHover?.(null)}>
      {face && !blankFace(face)
        ? <TCGV2CardFace card={lightFace(face)} width={width} showEffects={effects} disablePointerTilt={!effects}
            fallback={<FallbackFace card={card} face={face} width={width} />} />
        : <FallbackFace card={card} face={null} width={width} />}
      {card.action && <div className={`arena-band ${card.action}`}>{ACTION_BAND[card.action]}</div>}
    </div>
  )
}

// Scenes and Galleries go by their set name, tidied (cardNames.js).
export function cardTitle(card, faces) {
  const face = card ? faces[String(card.card_id)] : null
  return cardLabel(card, face)
}
