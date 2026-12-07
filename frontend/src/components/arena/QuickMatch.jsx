import { useEffect, useMemo, useRef, useState } from 'react'
import { Layers, Shuffle } from 'lucide-react'
import { useT } from '../../i18n'
import { DeckShelf } from './hub/DeckBox'
import DeviceChip from './hub/DeviceChip'
import { DifficultyPicker, Skulls, difficultyOf } from './hub/Difficulty'
import { avatarThumb } from './hub/media'

const SPIN_MS = 1700
const TRIES = 5
const TEASE_MS = 2600

// While nobody is searching, the card slowly cycles through girls from the pool.
function Teaser({ pool }) {
  const picks = useMemo(() => {
    const withFace = pool.filter(o => o.avatar)
    return [...withFace].sort(() => Math.random() - 0.5).slice(0, 8)
  }, [pool])
  const [i, setI] = useState(0)
  useEffect(() => {
    if (picks.length < 2) return undefined
    const timer = setInterval(() => setI(n => (n + 1) % picks.length), TEASE_MS)
    return () => clearInterval(timer)
  }, [picks.length])
  return picks.map((o, n) => (n === i || n === (i + 1) % picks.length) && (
    <img key={o.id} className={`tease ${n === i ? 'show' : ''}`} src={avatarThumb(o.avatar, 600)} alt="" decoding="async"
      onError={e => { e.currentTarget.style.display = 'none' }} />
  ))
}

// Quick match: pick a deck and a difficulty, hit Find match, the roulette spins
// through the creators you can fight and lands on a random one.
export default function QuickMatch({ opponents, prefs, collection = [], starting, onStart, onEditDecks }) {
  const t = useT()
  const { playable, deckId: deck, deck: deckRow, setDeckId, difficulty, setDifficulty } = prefs
  const [spin, setSpin] = useState(null)
  const [searching, setSearching] = useState(false)
  const timer = useRef(null)
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  const pool = useMemo(() => opponents.filter(o => o.fightable && !o.denied_until), [opponents])
  useEffect(() => () => clearInterval(timer.current), [])

  // A creator whose catalogue can't build a deck after all is skipped: the next
  // random pick goes, up to TRIES times, and only the last failure is shown.
  const find = () => {
    if (!pool.length || !deck) return
    const started = Date.now()
    setSearching(true)
    clearInterval(timer.current)
    timer.current = setInterval(async () => {
      if (Date.now() - started < SPIN_MS) { setSpin(pool[Math.floor(Math.random() * pool.length)]); return }
      clearInterval(timer.current)
      const tried = new Set()
      let ok = false
      for (let i = 0; i < TRIES; i += 1) {
        const left = pool.filter(o => !tried.has(o.id))
        if (!left.length) break
        const pick = left[Math.floor(Math.random() * left.length)]
        tried.add(pick.id)
        setSpin(pick)
        if (await onStart(pick.id, deck, difficulty, i < TRIES - 1)) { ok = true; break }
      }
      timer.current = null
      // On success the match takes over the page; stay busy until it does.
      if (!ok) setSearching(false)
    }, 90)
  }

  const busy = starting || searching
  const level = difficultyOf(difficulty)
  return (
    <div className="ah-quick">
      <section className="ah-quick-spin">
        <div className={`roulette ${spin ? 'on' : 'idle'}`}>
          {spin?.avatar && <img src={avatarThumb(spin.avatar, 600)} alt="" decoding="async" />}
          {!spin && <><Teaser pool={pool} /><b className="mystery">?</b><span className="hint">{t("Who's next?")}</span></>}
          {spin && <strong>{spin.name}</strong>}
        </div>
        <div className="ah-loadout">
          <span className={`d-${difficulty}`}><Skulls id={difficulty} size={16} /> {t(level.label)}</span>
          <span><Layers size={16} /> {deckRow ? deckRow.name : t('No deck')}</span>
        </div>
        <DeviceChip ceiling={level.ceiling} />
        <button type="button" className="ah-fight" disabled={!deck || !pool.length || busy} onClick={find}>
          <Shuffle size={24} /> {busy ? t('Finding…') : t('Find match')}
        </button>
      </section>
      <section className="ah-quick-setup">
        <h3 className="ah-h">{t('Difficulty')}</h3>
        <DifficultyPicker value={difficulty} onChange={setDifficulty} />
        <h3 className="ah-h">{t('Your deck')}</h3>
        <DeckShelf decks={playable} byId={byId} value={deck} onChange={setDeckId} onEditDecks={onEditDecks} compact />
      </section>
    </div>
  )
}
