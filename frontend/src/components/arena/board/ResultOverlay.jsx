import { useState } from 'react'
import toast from 'react-hot-toast'
import { Coins, Crown, LogOut } from 'lucide-react'
import { useT } from '../../../i18n'
import { arenaApi } from '../../../lib/api'
import { ARENA_RHYTHMS, ARENA_ZONES, useDeviceStore } from '../../../store/deviceStore'
import StakePicker from '../StakePicker'
import GameOver from './GameOver'
import TCGV2CardFace from '../../tcg-v2/TCGV2CardFace'

const PUNISH = { milking: 'Milking', ruin: 'Ruin', tease: 'Tip tease', surrender: 'Milking' }
// One line on what the punishment wants from you.
const PUNISH_TIP = {
  ruin: 'She drives you up. Hit Cum when you cum and she stops dead. {n} rounds.',
  milking: 'You came, so she keeps milking. Every Cum counts.',
  tease: 'Tip only. No finish allowed.',
  surrender: 'A short milking for giving up.',
}
const ZONE_LABEL = { tip: 'Tip', upper: 'Upper', middle: 'Middle', base: 'Base', full: 'Full' }
const RHYTHM_LABEL = { steady: 'Steady', waves: 'Waves', bursts: 'Bursts', slow_tease: 'Tease' }
const FINISH_SPEEDS = [['Slow', 0.4], ['Med', 0.6], ['Fast', 0.8], ['Full', 1]]

function FinishPicker({ pattern, onChange }) {
  const t = useT()
  const setup = useDeviceStore(s => s.arenaDevice)
  if (!pattern) return null
  const chip = (active, label, onClick, key) => (
    <button key={key} type="button" className={`arena-chip-btn ${active ? 'on' : ''}`} onClick={onClick}>{t(label)}</button>
  )
  return (
    <div className="arena-hud-group">
      {ARENA_ZONES.filter(z => setup.zones[z]).map(z => chip(pattern.zone === z, ZONE_LABEL[z], () => onChange(p => ({ ...p, zone: z })), z))}
      <i className="sep" />
      {ARENA_RHYTHMS.filter(r => setup.rhythms[r]).map(r => chip(pattern.rhythm === r, RHYTHM_LABEL[r], () => onChange(p => ({ ...p, rhythm: r })), r))}
      <i className="sep" />
      {FINISH_SPEEDS.map(([label, speed]) => chip(Math.abs(pattern.speed - speed) < 0.01, label, () => onChange(p => ({ ...p, speed })), label))}
    </div>
  )
}

function DoubleOrNothing({ rewards, matchId, collection, opponentId, onRematch, decks }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState({ cards: [], allIn: false })
  const [deckId, setDeckId] = useState(null)
  const [busy, setBusy] = useState(false)
  const s = rewards.stakes
  const lostRarities = (s.cards || []).map(id => s.faces?.[id]?.print_rarity || s.faces?.[id]?.rarity_class).filter(Boolean)
  const valid = (decks || []).filter(d => d.validation?.valid)
  const go = async () => {
    setBusy(true)
    try {
      const { data } = await arenaApi.double(matchId, { card_ids: pick.cards, deck_id: deckId ?? valid[0]?.id ?? null })
      onRematch?.(data)
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('Could not start Double or nothing'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className="arena-hud-btn danger" onClick={() => setOpen(o => !o)}>{t('Double or nothing')}</button>
      {open && (
        <div className="arena-hud-pop">
          <select className="arena-input" value={deckId ?? valid[0]?.id ?? ''} onChange={e => setDeckId(Number(e.target.value))}>
            {valid.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <StakePicker opponentId={opponentId} collection={collection} value={pick} onChange={setPick} required={lostRarities} />
          <button type="button" className="arena-hud-btn primary" disabled={busy || pick.cards.length !== lostRarities.length} onClick={go}>
            {busy ? t('Shuffling…') : t('Rematch')}
          </button>
        </div>
      )}
    </div>
  )
}

// Rules §6.11 / §6.13 after the match: one game-over band (GameOver) with a
// single word title, the stats, rewards, punishment and buttons in one row.
export default function ResultOverlay({ state, rewards, device, onLeave, onCum, matchId, collection, onRematch, decks, scriptOn }) {
  const t = useT()
  const won = state.result?.winner === 'player'
  const after = device.after
  const locked = after && !after.unlocked
  const r = rewards || {}
  const ranked = r.ranked
  const stakes = r.stakes
  const punish = after && after.kind !== 'finish' && !after.ended
  return (
    <>
      {after?.kind === 'milking' && <div className="arena-haze" style={{ opacity: 1 }} />}
      {device.ruined && <div className="arena-ruined-hud">{t('RUINED')}</div>}
      <GameOver won={won} title={won ? 'VICTORY' : 'GAME OVER'}>
        <div className="arena-hud-stats">
          <span><b>{state.round}</b>{t('Rounds')}</span>
          <span><b>{state.stats.edges}</b>{t('Edges')}</span>
          <span><b>{state.stats.cums}</b>{t('Cums')}</span>
        </div>
        {won && r.card && <div className="arena-hud-card" data-tip={r.card.display_name}><TCGV2CardFace card={r.card} width={56} /></div>}
        <div className="arena-hud-chips">
          {r.credits != null && <span className="gold"><Coins size={15} /> +{r.credits}{r.held ? ' ×1.5' : ''}</span>}
          {r.all_in_bonus && <span className="gold"><Coins size={15} /> +{r.all_in_bonus} {t('All-in')}</span>}
          {r.conquered && <span className="gold"><Crown size={15} /> {t('Conquered')}</span>}
          {ranked && <span className={ranked.change > 0 || ranked.promoted ? 'up' : 'down'}>
            {ranked.promoted ? t('Promoted · {tier}', { tier: t(ranked.promoted) })
              : ranked.demoted ? t('Demoted · {tier}', { tier: t(ranked.demoted) })
                : `${ranked.change > 0 ? '+' : ''}${ranked.change} RP`}
          </span>}
          {stakes?.cards?.length > 0 && <span className={stakes.direction === 'win' ? 'up' : 'down'}
            data-tip={stakes.cards.map(id => stakes.faces?.[id]?.display_name).join(', ')}>
            {stakes.direction === 'win' ? t('+{n} cards', { n: stakes.cards.length }) : t('−{n} cards', { n: stakes.cards.length })}
          </span>}
          {r.destroyed?.length > 0 && <span className="down" data-tip={r.destroyed.map(c => c.display_name).join(', ')}>{t('{n} destroyed', { n: r.destroyed.length })}</span>}
          {r.denied_hours && <span className="down">{t('Denied {n}h', { n: r.denied_hours })}</span>}
          {punish && <span className="punish" data-tip={t(PUNISH_TIP[after.kind], { n: after.ruinTotal })}>{t(PUNISH[after.kind])}
            {after.kind === 'ruin' && ` ${Math.min(after.ruinDone + 1, after.ruinTotal)}/${after.ruinTotal}`}
            {device.leaveIn ? ` · ${device.leaveIn}s` : ''}</span>}
          {punish && <span className="muted">{t(PUNISH_TIP[after.kind], { n: after.ruinTotal })}</span>}
          {won && scriptOn && <span className="muted">{t('Her script is driving')}</span>}
        </div>
        {won && r.finish?.length > 0 && !scriptOn && <FinishPicker pattern={device.finishPattern} onChange={device.setFinishPattern} />}
        {!won && r.double_available && stakes && (
          <DoubleOrNothing rewards={r} matchId={matchId} collection={collection} opponentId={state.opponent.id} onRematch={onRematch} decks={decks} />
        )}
        {punish && (after.kind === 'ruin' || after.kind === 'milking') && (
          <button type="button" className="arena-hud-btn danger" onClick={onCum} data-tip={t('Cum (C)')}>{t('Cum')} <kbd>C</kbd></button>
        )}
        <button type="button" className="arena-hud-btn primary" disabled={!!locked} onClick={onLeave}>
          <LogOut size={16} /> {after?.kind === 'milking' ? t('Leave Room') : t('Leave')}{device.leaveIn ? ` ${device.leaveIn}s` : ''}
        </button>
      </GameOver>
    </>
  )
}
