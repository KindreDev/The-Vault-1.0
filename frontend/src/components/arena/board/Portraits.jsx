import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crown, Gem } from 'lucide-react'
import { useT } from '../../../i18n'

const MAX_ENERGY = 6     // engine MAX_ENERGY: the big box shows the gems still to unlock
const MOOD_LABEL = { soft: 'Soft', horny: 'Horny', angry: 'Angry', break: 'About to break' }

function Pips({ count, on, className = '' }) {
  return <span className={`arena-pips ${className}`}>{Array.from({ length: count }, (_, i) => <i key={i} className={i < on ? 'on' : ''} />)}</span>
}

// Energy as cut gems with the number beside them, so it reads at a glance.
export function EnergyGems({ energy, max, big = false, her = false }) {
  const t = useT()
  return (
    <div className={`arena-energy ${big ? 'big' : ''} ${her ? 'her' : ''}`} data-coach={big ? 'energy' : undefined} data-tip={t('Energy: pays for cards. +1 max every round, up to 6.')}>
      {big && <span className="label">{t('Energy')}</span>}
      <span className="gems">{Array.from({ length: big ? MAX_ENERGY : max }, (_, i) => (
        <i key={i} className={i < energy ? 'on' : i < max ? '' : 'locked'} />
      ))}</span>
      <b>{energy}<small> / {max}</small></b>
    </div>
  )
}

// A number that counts to its new value instead of jumping.
export function useTick(value, ms = 450) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const start = performance.now()
    const a = from.current
    let raf = 0
    const step = now => {
      const k = Math.min(1, (now - start) / ms)
      const v = Math.round(a + (value - a) * (1 - (1 - k) ** 3))
      setShown(v)
      if (k < 1) raf = requestAnimationFrame(step)
      else from.current = value
    }
    raf = requestAnimationFrame(step)
    return () => { cancelAnimationFrame(raf); from.current = value }
  }, [value, ms])
  return shown
}

// Stamina as a thick bar: the lost chunk stays white for a moment, then drains.
export function StaminaBar({ value, max, big = false }) {
  const t = useT()
  const pct = max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  const [trail, setTrail] = useState(pct)
  useEffect(() => {
    if (pct >= trail) { setTrail(pct); return undefined }
    const id = setTimeout(() => setTrail(pct), 650)
    return () => clearTimeout(id)
  }, [pct, trail])
  const shown = useTick(value)
  return (
    <div className={`arena-sbar ${big ? 'big' : ''} ${pct < 25 ? 'low' : ''}`} data-tip={t('Stamina')}>
      <i className="trail" style={{ width: `${Math.max(pct, trail)}%` }} />
      <b style={{ width: `${pct}%` }} />
      <span>{shown} <small>/ {max}</small></span>
    </div>
  )
}

// Rules §10.4: neutral = her normal PFP; other moods crossfade to her mood
// photo (manual pick first, spice fallback) with a colored glow.
function herMood(state) {
  if (state.result?.winner === 'player' && state.result.reason !== 'surrender') return 'break'
  if (state.about_to_break) return 'break'
  return state.her.mood || 'neutral'
}

// Her side (left column): a tall portrait that is also the attack target,
// her Stamina, energy, crowns and face-down hand, speech bubble beside her.
export function HerTop({ state, line, targetable = false, onTarget, leader = null }) {
  const t = useT()
  const her = state.her
  const opponent = state.opponent
  const [broken, setBroken] = useState({})
  const mood = herMood(state)
  const portraits = opponent.portraits || {}
  const moodSrc = mood !== 'neutral' ? portraits[mood] : null
  const src = moodSrc && !broken[moodSrc] ? moodSrc : (opponent.avatar && !broken[opponent.avatar] ? opponent.avatar : null)
  const herWindow = state.pending?.kind === 'window' && state.pending.by === 'her'
  const knockedOut = state.result?.winner === 'player' && state.result.reason === 'ko'
  return (
    <div className={`arena-her mood-${mood} ${herWindow ? 'growing' : ''} ${knockedOut ? 'recoil' : ''}`}>
      <div className={`arena-her-portrait ${targetable ? 'target' : ''}`} data-coach="her" onClick={targetable ? onTarget : undefined}
        role={targetable ? 'button' : undefined} aria-label={targetable ? t('Attack her') : undefined}>
        <AnimatePresence initial={false}>
          {src && (
            <motion.img key={src} src={src} alt={opponent.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              exit={{ opacity: 0 }} transition={{ duration: 0.45 }} onError={() => setBroken(b => ({ ...b, [src]: true }))} />
          )}
        </AnimatePresence>
        <div className="plate">
          <span className="badges">
            {mood !== 'neutral' && <span className={`arena-mood ${mood}`}>{t(MOOD_LABEL[mood])}</span>}
            {her.power?.reigning && <span className="arena-power reigning" data-tip={t('All-time crown, still held: her finisher unlocks earlier and she gets one more')}>{t('Reigning Queen')}</span>}
            {her.power?.dethroned && <span className="arena-power dethroned" data-tip={t('Lost her all-time crown: starts angry and heals to 50 once')}>{t('Dethroned Queen')}</span>}
            {her.power?.on_fire && <span className="arena-power fire" data-tip={t('Holds the latest month crown: +10% to everything')}>{t('On Fire')}</span>}
          </span>
          <strong>{opponent.name}</strong>
        </div>
        {targetable && <span className="aim">{t('Attack her')}</span>}
      </div>
      {leader}
      <StaminaBar value={her.hp} max={her.max} big />
      <div className="arena-her-row">
        <EnergyGems her energy={her.energy} max={her.max_energy || 0} />
        {opponent.crowns > 0 && <span className="crowns" data-tip={t('Hall of Fame crowns')}><Crown size={18} /> {opponent.crowns}</span>}
        {opponent.hof_rank && <span className="rank">#{opponent.hof_rank}</span>}
      </div>
      <div className="arena-her-hand" aria-label={t('Her hand')} data-tip={t('{n} in hand', { n: her.hand_count })}>
        {Array.from({ length: her.hand_count }, (_, i) => <i key={i} style={{ '--k': i - (her.hand_count - 1) / 2 }} />)}
      </div>
      <AnimatePresence>
        {line && (
          <motion.div key={line.at} className="arena-bubble" initial={{ opacity: 0, x: -8, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {line.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// The player's portrait: Vault profile avatar, Stamina, blocks, Leader and relic perks.
export function PlayerStats({ state }) {
  const t = useT()
  const you = state.player
  const [broken, setBroken] = useState(false)
  return (
    <div className="arena-portrait you arena-you" data-coach="you">
      <div className="frame">
        {!broken && <img src="/api/gamification/profile/avatar" alt={t('You')} onError={() => setBroken(true)} />}
      </div>
      <div className="arena-stats">
        <StaminaBar value={you.hp} max={you.max} />
        <span className="arena-you-row">
          <span data-tip={t('Blocks')} className="blocks"><Pips className="blocks" count={you.max_blocks} on={you.blocks} /></span>
          {you.leader_text && <span className="perk" data-tip={t(you.leader_text)}><Crown size={15} /> {t('Leader')}</span>}
          {(you.relics || []).map(r => <span key={r.card_id} className="perk" data-tip={t(r.text)}><Gem size={15} /> {t(r.kind)}</span>)}
        </span>
      </div>
    </div>
  )
}
