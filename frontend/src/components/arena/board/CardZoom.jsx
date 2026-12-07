import { createPortal } from 'react-dom'
import { useT } from '../../../i18n'
import BoardCard, { cardTitle } from './BoardCard'

const ZOOM_WIDTH = 220
const PANEL_WIDTH = 250
const GAP = 12
const ROLE_LABEL = { leader: 'Leader', scene: 'Scene', gallery: 'Gallery', cosplay: 'Cosplay', collab: 'Collab', hof: 'Hall of Fame' }
const ACTION_LABEL = { calm: 'Calm', shift: 'Shift', dare: 'Dare', overdrive: 'Overdrive Dare' }

// Where the zoom goes: above a hand card, beside anything else, always on screen.
function place(rect) {
  const height = ZOOM_WIDTH * 1.5
  const total = ZOOM_WIDTH + GAP + PANEL_WIDTH
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clampX = x => Math.max(8, Math.min(vw - total - 8, x))
  const clampY = y => Math.max(8, Math.min(vh - height - 8, y))
  if (rect.top > vh * 0.62) {
    return { left: clampX(rect.left + rect.width / 2 - ZOOM_WIDTH / 2), top: clampY(rect.top - height + 30), flip: false }
  }
  const right = rect.left + rect.width / 2 > vw / 2
  const left = right ? rect.left - GAP - total : rect.right + GAP
  return { left: clampX(left), top: clampY(rect.top + rect.height / 2 - height / 2), flip: right }
}

// "Attack 3 · Composure 6 · −3 per attack" → three stat tiles; "Seductive —
// Covering: attacker −3 more." → a keyword pill and its effect; anything else
// (a conditional bonus) as a small line.
const STAT_LINE = /^Attack ([\d×]+) · Composure (\d+) · −(\d+) per attack$/
const KEYWORD_LINE = /^([A-Z][\w ]+?) — (.+)$/

function CardLines({ lines, slot }) {
  const t = useT()
  let stats = null
  const keywords = []
  const notes = []
  for (const line of lines) {
    const s = STAT_LINE.exec(line)
    const k = !s && KEYWORD_LINE.exec(line)
    if (s) stats = { attack: s[1], composure: s[2], drain: s[3] }
    else if (k) keywords.push({ name: k[1], text: k[2] })
    else notes.push(line)
  }
  if (!stats && !keywords.length && !notes.length) return <div className="lines"><p>{t('No special rules.')}</p></div>
  return (
    <div className="lines">
      {stats && (
        <div className="zstats">
          <span className="atk"><b>{stats.attack}</b><small>{t('Attack')}</small></span>
          <span className="comp"><b>{slot ? `${Math.max(0, slot.composure)}/${slot.max}` : stats.composure}</b><small>{t('Composure')}</small></span>
          <span className="drain" data-tip={t('Composure she loses each time she attacks')}><b>−{stats.drain}</b><small>{t('Per attack')}</small></span>
        </div>
      )}
      {keywords.map(k => (
        <div key={k.name} className="zkw"><b>{t(k.name)}</b><span>{t(k.text)}</span></div>
      ))}
      {notes.map((line, i) => <p key={i} className="znote">{t(line)}</p>)}
    </div>
  )
}

// The hovered card about twice its size, with a see-through panel in its
// rarity color saying what it does (rules §10.5). Never catches the pointer.
export default function CardZoom({ zoom, faces, energy, state }) {
  const t = useT()
  if (!zoom?.card || !zoom.rect) return null
  const { card } = zoom
  const pos = place(zoom.rect)
  const lines = card.text || []
  // On the board: how she's doing right now.
  const slot = state && [...(state.player?.field || []), ...(state.her?.field || [])].find(sl => sl.uid === card.uid)
  const short = zoom.hand && energy != null && card.cost > energy
  const panel = (
    <div className={`arena-zoom-panel r-${card.rarity}`}>
      <strong>{cardTitle(card, faces) || t(ROLE_LABEL[card.role] || 'Card')}</strong>
      <span className="kind">
        {card.rarity} · {t(card.action ? ACTION_LABEL[card.action] : ROLE_LABEL[card.role] || card.role)}
        {card.role !== 'leader' && <i className="gem">{card.cost}</i>}
      </span>
      {(card.kind === 'performer' || card.kind === 'spell') && (
        <span className={`kindtag ${card.kind}`}>{card.kind === 'performer' ? t('Girl') : t('Skill')}</span>
      )}
      {slot && (!slot.ready || slot.heated || slot.edged) && (
        <span className="now">
          {[!slot.ready && t('Warming up'), slot.heated && t('Heated'), slot.edged && t('Edging used')].filter(Boolean).join(' · ')}
        </span>
      )}
      <CardLines lines={lines} slot={slot} />
      {short && <span className="short">{t('Not enough energy')}</span>}
    </div>
  )
  return createPortal(
    <div className={`arena-zoom ${pos.flip ? 'flip' : ''}`} style={{ left: pos.left, top: pos.top }}>
      <BoardCard card={card} faces={faces} width={ZOOM_WIDTH} />
      {panel}
    </div>,
    document.body,
  )
}
