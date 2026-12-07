import { memo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, ArrowLeft, Crown, Heart, Pencil, Save, Trash2, Wand2 } from 'lucide-react'
import { useT } from '../../../i18n'
import TCGV2CardFace from '../../tcg-v2/TCGV2CardFace'
import ConfirmDialog from '../hub/ConfirmDialog'
import LazyFace from './LazyFace'
import { lightFace } from '../hub/media'
import { DECK_SIZE, MAX_BOND, PERFORMER_ROLES, RARITY_OF_COST, deckSize } from './deckMath'

const ERRORS = {
  no_leader: 'Pick a Leader.',
  leader_not_creator_card: 'The Leader must be a Creator or Character card.',
  too_many_relics: 'Max 3 Bond cards.',
  missing_cards: 'Some cards left your collection. Take out the red ones.',
}
function errorText(t, code) {
  if (code.startsWith('deck_size:')) return t('The deck needs exactly 20 cards (now {n}).', { n: code.split(':')[1] })
  if (code.startsWith('too_many_copies')) return t('Too many copies of one card.')
  return t(ERRORS[code] || code)
}

function Curve({ rows }) {
  const t = useT()
  const bins = [1, 2, 3, 4, 5].map(c => rows.filter(r => r.card.cost === c).reduce((n, r) => n + r.count, 0))
  const top = Math.max(4, ...bins)
  return (
    <div className="db-curve" data-tip={t('Cards per cost')}>
      {bins.map((n, i) => (
        <span key={i} className={`r-${RARITY_OF_COST[i + 1]}`}>
          <i style={{ height: `${(n / top) * 100}%` }} /><b>{n || ''}</b><small>{i + 1}</small>
        </span>
      ))}
    </div>
  )
}

// One card in the tray; extra copies show as a stack behind it.
const TrayCard = memo(function TrayCard({ card, count, missing, tag, onRemove, onHover }) {
  const t = useT()
  return (
    <motion.button type="button" layout className={`db-tray-card ${missing ? 'missing' : ''}`} style={{ '--stack': count - 1 }}
      initial={{ opacity: 0, y: -70, scale: 0.7 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -50, scale: 0.7 }}
      transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      draggable onDragStart={e => { e.dataTransfer.setData('text/x-deck-card', String(card.card_id)); e.dataTransfer.effectAllowed = 'move'; onHover(null) }}
      onClick={() => { onHover(null); onRemove(card) }} onMouseEnter={e => onHover(card, e.currentTarget.getBoundingClientRect())} onMouseLeave={() => onHover(null)}
      aria-label={t('Take one out')}>
      {Array.from({ length: Math.min(2, count - 1) }, (_, i) => <span key={i} className={`stack s${i + 1}`} />)}
      <LazyFace face={lightFace(card.face)} width={104} />
      {tag ? <span className="tag">{tag}</span> : count > 1 && <span className="count">×{count}</span>}
      {!tag && <span className={`cost r-${card.rarity}`}>{card.cost}</span>}
    </motion.button>
  )
})

// Bottom half of the editor: the deck itself. Drop cards here to add them.
export default function DeckTray({ draft, setName, byId, saving, validation, onAdd, onRemove, onHover, onAutoFill, onSave, onDelete, onBack, onLeader }) {
  const t = useT()
  const [over, setOver] = useState(false)
  const [asking, setAsking] = useState(false)
  const size = deckSize(draft)
  const missing = new Set(validation?.missing || [])
  const leader = byId[draft.leader_card_id]
  const rows = draft.slots.map(s => ({ ...s, card: byId[s.card_id] })).filter(r => r.card)
    .sort((a, b) => a.card.cost - b.card.cost || a.card.card_id - b.card.card_id)
  const girls = rows.filter(r => PERFORMER_ROLES.has(r.card.role)).reduce((n, r) => n + r.count, 0)
  const cheap = rows.filter(r => r.card.cost <= 2).reduce((n, r) => n + r.count, 0)
  const errors = (validation && !validation.valid ? validation.errors : [])
    .filter(e => !e.startsWith('not_deck_card') && !e.startsWith('relic_not_bond'))
  const drop = e => {
    e.preventDefault()
    setOver(false)
    const card = byId[Number(e.dataTransfer.getData('text/x-card'))]
    if (card) onAdd(card)
  }
  return (
    <section className={`db-tray ${over ? 'drop' : ''}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('text/x-card')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false) }} onDrop={drop}>
      <header className="db-tray-head">
        <button type="button" className="ah-btn" onClick={onBack} data-tip={t('All decks')}><ArrowLeft size={18} /> {t('Decks')}</button>
        <label className="db-name" data-tip={t('Rename the deck')}>
          <input value={draft.name} maxLength={60} onChange={e => setName(e.target.value)} aria-label={t('Deck name')} />
          <Pencil size={15} />
        </label>
        <button type="button" className={`db-leader-chip ${leader ? '' : 'empty'}`} onClick={onLeader} data-tip={leader?.passive ? t(leader.passive) : t('Pick a Leader')}>
          {leader ? <span className="mini"><TCGV2CardFace card={lightFace(leader.face)} width={34} /></span> : <Crown size={20} />}
          <span><small>{t('Leader')}</small><b>{leader ? leader.face?.display_name : t('Pick one')}</b></span>
        </button>
        <div className={`db-count ${size === DECK_SIZE ? 'ok' : ''}`} data-tip={t('{girls} girls · {skills} Skills', { girls, skills: size - girls })}>
          <b>{size}<small>/{DECK_SIZE}</small></b><span>{t('Cards')}</span>
        </div>
        <div className="db-count" data-tip={t('Bond cards: never drawn, each gives a bonus all match')}>
          <b>{draft.relic_card_ids.length}<small>/{MAX_BOND}</small></b><span>{t('Bond')}</span>
        </div>
        <Curve rows={rows} />
        {size >= 10 && cheap === 0 && <span className="db-warn" data-tip={t('Energy starts at 1: you can’t play anything on turns 1 and 2')}><AlertTriangle size={16} /> {t('No 1–2 cost cards')}</span>}
        <span className="db-spacer" />
        <button type="button" className="ah-btn" onClick={onAutoFill} disabled={size >= DECK_SIZE} data-tip={t('Fills the empty slots')}>
          <Wand2 size={17} /> {t('Auto-fill')}
        </button>
        <button type="button" className="ah-fight small gold" onClick={onSave} disabled={saving}><Save size={18} /> {saving ? t('Saving…') : t('Save')}</button>
        {onDelete && <button type="button" className="ah-btn" onClick={() => setAsking(true)} aria-label={t('Delete deck')} data-tip={t('Delete deck')}><Trash2 size={17} /></button>}
      </header>
      {errors.length > 0 && <div className="db-errors">{errors.map(e => <span key={e}>{errorText(t, e)}</span>)}</div>}
      <div className="db-tray-row">
        <AnimatePresence initial={false}>
          {draft.relic_card_ids.map(id => byId[id] && (
            <TrayCard key={`b${id}`} card={byId[id]} count={1} tag={<><Heart size={13} /> {t('Bond')}</>} missing={missing.has(id)} onRemove={onRemove} onHover={onHover} />
          ))}
          {rows.map(r => <TrayCard key={r.card_id} card={r.card} count={r.count} missing={missing.has(r.card_id)} onRemove={onRemove} onHover={onHover} />)}
        </AnimatePresence>
        {draft.slots.filter(s => !byId[s.card_id]).map(s => (
          <button key={`m${s.card_id}`} type="button" className="db-tray-gone" onClick={() => onRemove({ card_id: s.card_id, role: 'scene' })}
            data-tip={t('You don’t own this card anymore. Click to take it out')}>{t('Missing card')}{s.count > 1 ? ` ×${s.count}` : ''}</button>
        ))}
        {Array.from({ length: Math.max(0, Math.min(6, DECK_SIZE - size)) }, (_, i) => (
          <span key={`e${i}`} className="db-tray-empty">{i === 0 ? t('{n} empty', { n: DECK_SIZE - size }) : ''}</span>
        ))}
      </div>
      {asking && <ConfirmDialog title="Delete this deck?" body={t('“{name}” will be gone. Your cards stay in your collection.', { name: draft.name })}
        confirm="Delete" cancel="Cancel" danger onConfirm={() => { setAsking(false); onDelete() }} onCancel={() => setAsking(false)} />}
    </section>
  )
}
