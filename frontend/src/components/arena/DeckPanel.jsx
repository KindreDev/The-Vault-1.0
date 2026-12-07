import { useState } from 'react'
import { AlertTriangle, Crown, Heart, Minus, Pencil, Save, Trash2, X } from 'lucide-react'
import { useT } from '../../i18n'
import TCGV2CardFace from '../tcg-v2/TCGV2CardFace'
import ConfirmDialog from './hub/ConfirmDialog'
import { artPosition, cardArt, lightFace } from './hub/media'
import { cardLabel } from './cardNames'

const LIMITS = { cards: 20, relics: 3 }
const PERFORMERS = new Set(['scene', 'cosplay', 'collab'])
const ROLE_LABEL = { scene: 'Scene', gallery: 'Gallery', cosplay: 'Cosplay', collab: 'Collab', hof: 'Hall of Fame' }

export function maxCopies(card) {
  return card.role === 'hof' || card.rarity === 'SPR' ? 1 : 3
}

export function deckCounts(draft, byId) {
  const out = { cards: 0, hof: 0, spr: 0, ur: 0, relics: draft.relic_card_ids.length }
  for (const slot of draft.slots) {
    const card = byId[slot.card_id]
    out.cards += slot.count
    if (!card) continue
    if (card.role === 'hof') out.hof += slot.count
    if (card.rarity === 'SPR') out.spr += slot.count
    if (card.rarity === 'UR') out.ur += slot.count
  }
  return out
}

const ERRORS = {
  no_leader: 'Pick a Leader (a Creator or Character card).',
  leader_not_creator_card: 'The Leader must be a Creator or Character card.',
  too_many_relics: 'Max 3 Bond cards.',
  missing_cards: 'Some cards left your collection. Remove them (marked red).',
}

function errorText(t, code) {
  if (code.startsWith('deck_size:')) return t('The deck needs exactly 20 cards (now {n}).', { n: code.split(':')[1] })
  if (code.startsWith('too_many_copies')) return t('Too many copies of one card.')
  return t(ERRORS[code] || code)
}

// How many cards at each cost, as bars (the mana curve of other card games).
function CostCurve({ rows }) {
  const t = useT()
  const bins = [1, 2, 3, 4, 5].map(c => rows.filter(r => r.card?.cost === c).reduce((n, r) => n + r.count, 0))
  const top = Math.max(4, ...bins)
  const performers = rows.filter(r => PERFORMERS.has(r.card?.role)).reduce((n, r) => n + r.count, 0)
  const spells = rows.reduce((n, r) => n + r.count, 0) - performers
  return (
    <div className="ah-curve">
      <div className="bars">
        {bins.map((n, i) => (
          <div key={i} className={`r-${['C', 'R', 'SR', 'UR', 'SPR'][i]}`}>
            <span className="n">{n || ''}</span>
            <i style={{ height: `${(n / top) * 100}%` }} />
            <b>{i + 1}</b>
          </div>
        ))}
      </div>
      <div className="split">
        <span data-tip={t('Scenes, Cosplay and Collabs: they stay on the board and attack')}><b>{performers}</b> {t('Performers')}</span>
        <span data-tip={t('Galleries and Hall of Fame cards: played once')}><b>{spells}</b> {t('Skills')}</span>
      </div>
      {rows.length >= 10 && bins[0] + bins[1] === 0 && (
        <p className="ah-curve-warn"><AlertTriangle size={16} /> {t('No 1 or 2 cost cards: you can’t play anything on turns 1 and 2.')}</p>
      )}
    </div>
  )
}

// One card in the deck list: cost gem, name, a slice of its art, copies.
function Strip({ card, count, missing, onRemove, relic, onHover }) {
  const t = useT()
  const art = cardArt(card?.face)
  return (
    <div className={`ah-strip r-${card?.rarity || 'C'} ${missing ? 'missing' : ''}`}
      onMouseEnter={e => card && onHover?.(card, e.currentTarget.getBoundingClientRect())} onMouseLeave={() => onHover?.(null)}>
      <span className="gem">{relic ? <Heart size={16} /> : (card?.cost ?? '?')}</span>
      <span className="art" style={art ? { backgroundImage: `url("${art}")`, backgroundPosition: artPosition(card?.face) } : undefined} />
      <span className="name" data-tip={relic && card?.relic ? t(card.relic.text) : card?.face?.display_name}>
        {cardLabel(card, card?.face) || t('Missing card')}
        {relic && card?.relic && <small>{t(card.relic.text)}</small>}
        {!relic && card && <small>{t(ROLE_LABEL[card.role] || card.role)} · {t(PERFORMERS.has(card.role) ? 'Girl' : 'Skill')}</small>}
      </span>
      {!relic && <span className="count">{count > 1 ? `×${count}` : ''}</span>}
      <button type="button" onClick={() => { onHover?.(null); onRemove() }} aria-label={t('Remove one')}>{relic ? <X size={16} /> : <Minus size={16} />}</button>
    </div>
  )
}

// The open deck: name, Leader, limits, curve, the card list, save.
export default function DeckPanel({ draft, setDraft, byId, counts, saving, onSave, onDelete, serverValidation, onHover }) {
  const t = useT()
  const [asking, setAsking] = useState(false)
  const missing = new Set(serverValidation?.missing || [])
  const leader = byId[draft.leader_card_id]
  const rows = draft.slots.map(s => ({ ...s, card: byId[s.card_id] }))
    .sort((a, b) => (a.card?.cost ?? 9) - (b.card?.cost ?? 9) || (a.card?.face?.display_name || '').localeCompare(b.card?.face?.display_name || ''))
  const dec = id => setDraft(d => ({ ...d, slots: d.slots.map(s => (s.card_id === id ? { ...s, count: s.count - 1 } : s)).filter(s => s.count > 0) }))
  const full = counts.cards === 20
  const counter = (key, label, tip) => (
    <div className={counts[key] > LIMITS[key] || (key === 'cards' && !full) ? 'over' : ''} data-tip={tip}>
      <b>{counts[key]}<small>/{LIMITS[key]}</small></b><span>{t(label)}</span>
    </div>
  )
  return (
    <aside className="ah-deckpanel">
      <label className="ah-deckname-wrap" data-tip={t('Rename the deck')}>
        <input className="ah-deckname" value={draft.name} maxLength={60} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} aria-label={t('Deck name')} />
        <Pencil size={16} />
      </label>
      <div className={`ah-leader ${leader ? 'has-card' : 'empty'}`}>
        {leader && <span className="leader-card"><TCGV2CardFace card={lightFace(leader.face)} width={78} /></span>}
        <Crown size={20} className="crown" />
        <div>
          <small>{t('Leader')}</small>
          <strong>{leader ? leader.face?.display_name : t('Pick one from the Leader tab')}</strong>
          {leader?.passive && <span>{t(leader.passive)}</span>}
        </div>
        {leader && <button type="button" className="arena-icon-btn" onClick={() => setDraft(d => ({ ...d, leader_card_id: null }))} aria-label={t('Remove')}><X size={16} /></button>}
      </div>
      <div className="ah-counters">
        {counter('cards', 'Cards')}
        {counter('relics', 'Bond', t('Bond cards: never drawn, each gives a bonus all match'))}
      </div>
      <div className="ah-fill"><i style={{ width: `${Math.min(100, (counts.cards / 20) * 100)}%` }} className={full ? 'full' : ''} /></div>
      <CostCurve rows={rows} />
      <div className="ah-strips">
        {draft.relic_card_ids.map(id => (
          <Strip key={`r${id}`} relic card={byId[id]} missing={missing.has(id) || !byId[id]} onHover={onHover}
            onRemove={() => setDraft(d => ({ ...d, relic_card_ids: d.relic_card_ids.filter(r => r !== id) }))} />
        ))}
        {rows.map(({ card_id: id, count, card }) => (
          <Strip key={id} card={card} count={count} missing={missing.has(id) || !card} onRemove={() => dec(id)} onHover={onHover} />
        ))}
        {!rows.length && !draft.relic_card_ids.length && <span className="arena-muted">{t('Click cards on the left to add them.')}</span>}
      </div>
      {serverValidation && !serverValidation.valid && (
        <div className="ah-errors">
          {serverValidation.errors.filter(e => !e.startsWith('not_deck_card') && !e.startsWith('relic_not_bond')).map(e => (
            <span key={e}>{errorText(t, e)}</span>
          ))}
        </div>
      )}
      <div className="ah-deckactions">
        <button type="button" className="ah-fight small gold" onClick={onSave} disabled={saving}>
          <Save size={20} /> {saving ? t('Saving…') : t('Save deck')}
        </button>
        {onDelete && (
          <button type="button" className="arena-hud-btn" data-tip={t('Delete deck')} aria-label={t('Delete deck')} onClick={() => setAsking(true)}>
            <Trash2 size={18} />
          </button>
        )}
      </div>
      {asking && <ConfirmDialog title="Delete this deck?" body={t('“{name}” will be gone. Your cards stay in your collection.', { name: draft.name })}
        confirm="Delete" cancel="Cancel" danger onConfirm={() => { setAsking(false); onDelete() }} onCancel={() => setAsking(false)} />}
    </aside>
  )
}
