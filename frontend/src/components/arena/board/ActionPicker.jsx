import { useState } from 'react'
import { Play } from 'lucide-react'
import { useT } from '../../../i18n'
import { ARENA_RHYTHMS, ARENA_ZONES, useDeviceStore } from '../../../store/deviceStore'
import { cardPattern } from '../arenaDevice'

const ZONE_LABEL = { tip: 'Tip', upper: 'Upper', middle: 'Middle', base: 'Base', full: 'Full shaft' }
const RHYTHM_LABEL = { steady: 'Steady', waves: 'Waves', bursts: 'Bursts', slow_tease: 'Slow tease' }
const TITLE = {
  calm: 'Calm: pick how her next attack plays',
  shift: 'Shift: pick how her next attack plays',
  dare: 'Dare: pick your speed, then survive it',
  overdrive: 'Overdrive Dare: pick your speed, then survive it',
}
// Edge Run is solo: the pattern drives your next picks instead of her attack.
const SOLO_TITLE = { calm: 'Calm: cool down', shift: 'Shift: pick the pattern for your next 3 cards' }
const SOLO_NOTE = { calm: 'Heat drops by 15.', shift: 'The device runs this pattern for your next 3 cards.' }
const NOTE = {
  calm: 'Her next attack hits 30% softer and runs at this pattern.',
  shift: 'Her next attack hits 25% softer and runs at this pattern.',
  dare: 'Survive without Edge or Cum: big damage to her. Edge = no damage and she gets a free hit. Cum = you lose.',
  overdrive: 'Faster, longer, bigger damage. Edge = no damage and she gets a free hit. Cum = you lose.',
}

// Rarity decides what the player picks (rules §4.2): R speed, SR + zone,
// UR + rhythm, SPR everything (Calm/Shift lock for her next 3 attacks).
export default function ActionPicker({ pending, card, busy, onChoose, solo }) {
  const t = useT()
  const setup = useDeviceStore(s => s.arenaDevice)
  const base = cardPattern(card, setup)
  const speeds = pending.speeds || []
  const [speed, setSpeed] = useState(speeds[Math.floor(speeds.length / 2)] ?? null)
  const [zone, setZone] = useState(base?.zone)
  const [rhythm, setRhythm] = useState(base?.rhythm)
  const choices = new Set(pending.choices || [])
  const go = () => onChoose({
    ...(choices.has('speed') ? { speed } : {}),
    ...(choices.has('zone') ? { zone } : {}),
    ...(choices.has('rhythm') ? { rhythm } : {}),
  })
  return (
    <div className="arena-picker">
      <strong>{t((solo && SOLO_TITLE[pending.action]) || TITLE[pending.action])}</strong>
      <span className="arena-muted">{t((solo && SOLO_NOTE[pending.action]) || NOTE[pending.action])}</span>
      {choices.has('speed') && (
        <div>
          <span className="arena-muted">{t('Speed')}</span>
          {speeds.map(v => (
            <button key={v} type="button" className={`arena-btn ${speed === v ? 'selected' : ''}`} onClick={() => setSpeed(v)}>
              {Math.round(v * 100)}%
            </button>
          ))}
        </div>
      )}
      {choices.has('zone') && (
        <div>
          <span className="arena-muted">{t('Zone')}</span>
          {ARENA_ZONES.filter(z => setup.zones[z]).map(z => (
            <button key={z} type="button" className={`arena-btn ${zone === z ? 'selected' : ''}`} onClick={() => setZone(z)}>
              {t(ZONE_LABEL[z])}
            </button>
          ))}
        </div>
      )}
      {choices.has('rhythm') && (
        <div>
          <span className="arena-muted">{t('Rhythm')}</span>
          {ARENA_RHYTHMS.filter(r => setup.rhythms[r]).map(r => (
            <button key={r} type="button" className={`arena-btn ${rhythm === r ? 'selected' : ''}`} onClick={() => setRhythm(r)}>
              {t(RHYTHM_LABEL[r])}
            </button>
          ))}
        </div>
      )}
      {card.rarity === 'SPR' && pending.kind === 'action' && (
        <span className="arena-muted">{solo ? null : t('SPR: this pattern holds for her next 3 attacks.')}</span>
      )}
      <button type="button" className="arena-btn primary" disabled={busy} onClick={go}>
        <Play size={16} /> {pending.kind === 'dare' ? t('Start the Dare') : t('Lock it in')}
      </button>
    </div>
  )
}
