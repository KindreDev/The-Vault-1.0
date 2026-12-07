import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Coins, Swords, X, Zap } from 'lucide-react'
import { useT } from '../../i18n'
import ModalLayer from '../ModalLayer'
import StakePicker from './StakePicker'
import { DeckShelf } from './hub/DeckBox'
import DeviceChip from './hub/DeviceChip'
import { DIFFICULTIES, DifficultyPicker, difficultyOf } from './hub/Difficulty'
import { avatarThumb } from './hub/media'

export { DIFFICULTIES }
const ACTION = { calm: 'Calm', shift: 'Shift', dare: 'Dare', overdrive: 'Overdrive Dare' }

// The pre-match screen: her on the left; difficulty, deck and stakes on the right.
export default function MatchSetup({ opponent, decks, prefs, collection = [], starting, onStart, onClose, onEditDecks }) {
  const t = useT()
  const { playable, deckId, setDeckId, difficulty, setDifficulty } = prefs
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  const deck = decks.find(d => d.id === deckId)
  // Cards from the effect library don't flip any more (rules §4.6): the flip Bond card gives +1 opening card.
  const hasFlip = false
  const scenes = [...new Set((deck?.slots || []).map(s => s.card_id))].filter(id => byId[id]?.role === 'scene')
  const [flipId, setFlipId] = useState(null)
  const [staking, setStaking] = useState(false)
  const [stake, setStake] = useState({ cards: [], allIn: false })
  const flipValue = scenes.includes(flipId) ? flipId : (scenes[0] ?? null)
  const level = difficultyOf(difficulty)
  const toggleStake = () => { setStaking(v => !v); setStake({ cards: [], allIn: false }) }
  return (
    <ModalLayer>
      <div className="arena-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
        <motion.div className="ah-setup arena-root" initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}>
          <aside className="her">
            {opponent.avatar ? <img src={avatarThumb(opponent.avatar, 900)} alt="" decoding="async" /> : <div className="ph" />}
            <div className="plate">
              <small>{t('Your opponent')}</small>
              <h2>{opponent.name}</h2>
              <span><Zap size={16} /> {t('Power')} +{opponent.power}% · {t(opponent.personality)}</span>
              <span><Swords size={16} /> {opponent.wins}–{opponent.losses}{opponent.rematch_level ? ` · ${t('Rematch {n}', { n: opponent.rematch_level })}` : ''}</span>
            </div>
          </aside>
          <div className="main">
            <header>
              <h2>{t('Prepare for battle')}</h2>
              <button type="button" className="arena-icon-btn" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
            </header>
            <section>
              <h3 className="ah-h">{t('Difficulty')}</h3>
              <DifficultyPicker value={difficulty} onChange={setDifficulty} />

              <h3 className="ah-h">{t('Your deck')}</h3>
              <DeckShelf decks={playable} byId={byId} value={deckId} onChange={setDeckId} onEditDecks={onEditDecks} compact />

              {hasFlip && scenes.length > 0 && <>
                <h3 className="ah-h">{t('Bond card: pick the Scene to flip')}</h3>
                <div className="ah-picks">
                  {scenes.map(id => (
                    <button key={id} type="button" className={flipValue === id ? 'on' : ''} onClick={() => setFlipId(id)}>
                      <b>{byId[id].face?.display_name || id}</b>
                      <small>{byId[id].rarity} · {t(ACTION[byId[id].action] || '')}</small>
                    </button>
                  ))}
                </div>
              </>}

              <button type="button" role="switch" aria-checked={staking} className={`ah-toggle ${staking ? 'on' : ''}`} onClick={toggleStake}>
                <span className="switch"><i /></span>
                <Coins size={20} />
                <span><b>{t('Bet cards')}</b><small>{t('She matches card for card, rarity for rarity.')}</small></span>
              </button>
              {staking && <StakePicker opponentId={opponent.id} deckId={deckId} collection={collection} value={stake} onChange={setStake} />}
            </section>
            <footer>
              <DeviceChip ceiling={level.ceiling} />
              <button type="button" className="arena-hud-btn" onClick={onClose}>{t('Cancel')}</button>
              <button type="button" className="ah-fight small" disabled={!deckId || starting}
                onClick={() => onStart(deckId, difficulty, hasFlip ? flipValue : null, staking ? stake : null)}>
                <Swords size={22} /> {starting ? t('Shuffling…') : t('Fight')}
              </button>
            </footer>
          </div>
        </motion.div>
      </div>
    </ModalLayer>
  )
}

// A couple of seconds before every match: both portraits and her opening line.
export function VsScreen({ match, onDone }) {
  const t = useT()
  const opponent = match.state.opponent
  useEffect(() => { const timer = setTimeout(onDone, 2600); return () => clearTimeout(timer) }, [onDone])
  return (
    <ModalLayer>
      <motion.div className="arena-vs arena-root" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onDone}>
        <motion.figure initial={{ x: -120, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 120 }}>
          <img src="/api/gamification/profile/avatar" alt="" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
          <figcaption>{t('You')}</figcaption>
        </motion.figure>
        <motion.div className="vs" initial={{ scale: 2.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.25 }}>
          VS
          {match.line && <small>“{match.line.text}”</small>}
        </motion.div>
        <motion.figure className="her" initial={{ x: 120, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 120 }}>
          {opponent.avatar ? <img src={avatarThumb(opponent.avatar, 900)} alt="" /> : <div className="ph" />}
          <figcaption>{opponent.name}</figcaption>
        </motion.figure>
      </motion.div>
    </ModalLayer>
  )
}
