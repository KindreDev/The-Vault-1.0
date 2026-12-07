import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { Coins, Droplets, Flag, Hand, Landmark, Layers, LogOut, RefreshCw, Sparkles, Trophy, Zap } from 'lucide-react'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import { playSound, soundOn } from './arenaSound'
import BoardCard, { cardTitle } from './board/BoardCard'
import CardZoom from './board/CardZoom'
import FocusToggle from './board/FocusToggle'
import GameOver from './board/GameOver'
import Stage from './board/Stage'
import TopBar from './board/TopBar'
import FxCanvas from './board/Fx'
import { useRunFx } from './board/useBoardFx'
import './board/board.css'
import { useArenaMatch } from './useArenaMatch'
import { useRunDevice } from './useRunDevice'

const STALL_MS = 15000
const RUN_SOUND = { run_overload: 'ruined', run_bank_big: 'survived', run_bank: 'hit', run_window_done: 'win', run_failed: 'lose', run_dare_failed: 'fail', run_dare_survived: 'survived', play: 'slam' }

function logEntry(t, entry, cards, faces) {
  switch (entry.kind) {
    case 'pick': return [Layers, cardTitle(cards[entry.uid], faces) || t('a card')]
    case 'bank': return [Landmark, t('Banked'), `+${entry.points}`]
    case 'overload': return [Zap, t('Overload')]
    case 'dare': return [Sparkles, t('Dare survived'), `+${entry.points}`]
    case 'edge': return [Hand, t('Edge')]
    case 'cum': return [Droplets, t('Cum')]
    case 'end': return [Trophy, t('Run over'), `${entry.score}`]
    default: return [Sparkles, entry.kind]
  }
}

// Your guide for the run (Erika or the deck's Leader) as the tall portrait on the left.
function VoiceTop({ state, line }) {
  const t = useT()
  const voice = state.voice
  const [broken, setBroken] = useState(false)
  return (
    <div className="arena-her arena-voice">
      <div className={`arena-her-portrait ${!voice.avatar || broken ? 'no-pic' : ''}`}>
        {voice.avatar && !broken && <img src={voice.avatar} alt={voice.name} onError={() => setBroken(true)} />}
        <div className="plate">
          <span className="badges"><span className="arena-mood soft">{voice.kind === 'erika' ? t('Your guide') : t('Your Leader')}</span></span>
          <strong>{voice.name}</strong>
        </div>
      </div>
      <AnimatePresence>
        {line && (
          <motion.div key={line.at} className="arena-bubble" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
            {line.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// Rules §10.8: the device pattern queue (now + the next two) in the right column.
function PhaseQueue({ state }) {
  const t = useT()
  const phase = state.run_phase
  return (
    <div className="arena-queue">
      <h3>{t('Pattern')}</h3>
      <div className="now">
        <span>{t('Now')}</span>
        <strong>{phase.override ? t('Your pattern ({n} picks)', { n: phase.override.picks }) : t(phase.label)}</strong>
      </div>
      {phase.next.map((p, i) => (
        <div key={i}><span>{i === 0 ? t('Next') : t('Then')}</span><strong>{t(p.label)}</strong></div>
      ))}
    </div>
  )
}

// Pick 1 of 3, big and centered on the stage like a deckbuilder card reward.
function OfferRow({ state, faces, busy, onPick, onHover }) {
  const t = useT()
  const picking = state.phase === 'pick' && !state.pending && !busy
  return (
    <div className="arena-picks" aria-label={t('Pick one')}>
      {state.offer.map((uid, i) => {
        const card = state.cards[uid]
        const locked = card.role === 'hof' && state.heat < state.hof_unlock
        const ok = picking && !locked
        return (
          <button key={uid} type="button" className={`arena-pick ${ok ? '' : 'unplayable'} ${locked ? 'locked' : ''}`} onClick={() => ok && onPick(uid)}
            style={{ '--i': i }} data-tip={locked ? t('HOF cards unlock at Heat {n}', { n: state.hof_unlock }) : undefined}>
            {card.role === 'hof' && <span className="hof">{locked ? `${t('Heat')} ${state.hof_unlock}` : 'HOF'}</span>}
            <BoardCard card={card} faces={faces} width={230} onHover={onHover} />
            <span className="name">{cardTitle(card, faces)}</span>
          </button>
        )
      })}
    </div>
  )
}

// The player's Stamina is replaced by the Heat thermometer and the banked score.
function RunMeter({ state }) {
  const t = useT()
  const heat = Math.min(100, state.heat)
  return (
    <div className="arena-heat">
      <div className="top">
        <span className="label">{t('Heat')}</span>
        <b className={heat >= 80 ? 'hot' : ''}>{Math.round(heat)}</b>
        <span className="mult" data-tip={t('Edge now banks Heat × this')}>×{state.multiplier}</span>
        <span className="banked"><b>{state.banked}</b> {t('banked')}</span>
      </div>
      <div className={`gauge ${heat >= 80 ? 'hot' : ''}`} data-tip={t('Heat 100 = overload. 3 overloads fail the run')}>
        <i className="fill" style={{ width: `${heat}%` }} />
        <i className="hof" style={{ left: `${state.hof_unlock}%` }} data-tip={t('HOF unlock')} />
      </div>
      <div className="over">
        <span>{t('Overloads')}</span>
        {Array.from({ length: state.max_overloads }, (_, i) => <i key={i} className={i < state.overloads ? 'on' : ''} />)}
      </div>
    </div>
  )
}

// Same presentation as a battle result: a band over the board, then a strip.
function RunResult({ state, rewards, onLeave }) {
  const t = useT()
  const r = state.result
  // Giving up keeps what you banked: that is a finished run, not a failed one.
  const good = r.reason !== 'failed'
  return (
    <GameOver won={good} title={good ? 'RUN COMPLETE' : 'GAME OVER'}>
      <div className="arena-run-score"><b>{r.score}</b><span>{t('points')}</span></div>
      <div className="arena-hud-stats">
        <span><b>{state.stats.edges}</b>{t('Edges')}</span>
        <span><b>{state.stats.banks}</b>{t('Banks')}</span>
        <span><b>{state.stats.cums}</b>{t('Cums')}</span>
      </div>
      <div className="arena-hud-chips">
        {r.reason === 'window' && <span className="gold">×2 {t('Cum window')}</span>}
        {rewards?.new_best && <span className="gold"><Trophy size={15} /> {t('New best')}</span>}
        {rewards?.best != null && !rewards.new_best && <span className="muted">{t('Best {n}', { n: rewards.best })}</span>}
        {rewards?.credits > 0 && <span className="gold"><Coins size={15} /> +{rewards.credits}</span>}
      </div>
      <button type="button" className="arena-hud-btn primary" onClick={onLeave}><LogOut size={16} /> {t('Leave')}</button>
    </GameOver>
  )
}

// Edge Run on the battle board's layout (rules §10.8).
export default function RunBoard({ initial, onLeave }) {
  const t = useT()
  const qc = useQueryClient()
  const pressRef = useRef(null)
  const eventsRef = useRef(null)
  const arena = useArenaMatch(initial, {
    onPress: type => pressRef.current?.(type),
    onEvents: events => {
      eventsRef.current?.(events)
      if (!soundOn()) return
      const hit = Object.keys(RUN_SOUND).find(name => events.some(e => e.event === name))
      if (hit) playSound(RUN_SOUND[hit])
    },
  })
  const { state, faces, line, fx, hit, busy, pendingCard, endsAt } = arena
  const device = useRunDevice({ state, pendingCard })
  pressRef.current = device.onPress
  eventsRef.current = device.onEvents
  const [hovered, setHovered] = useState(null)
  useRunFx(state)
  const onHover = (card, rect) => setHovered(card ? { card, rect } : null)
  const best = useQuery({ queryKey: ['arena-run-best'], queryFn: () => arenaApi.runBest().then(r => r.data), staleTime: 60000 })
  const [confirmQuit, setConfirmQuit] = useState(false)
  const picking = state?.phase === 'pick' && !state?.pending
  const stallKey = picking ? state.picks : null
  useEffect(() => {
    if (stallKey == null) return undefined
    const id = setTimeout(() => arena.moment('run_stalling'), STALL_MS)
    return () => clearTimeout(id)
    // arena.moment is stable for this match
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stallKey])
  if (!state) return null
  const ended = state.phase === 'ended'
  const leave = () => {
    qc.invalidateQueries({ queryKey: ['arena-run-best'] })
    qc.invalidateQueries({ queryKey: ['arena-history'] })
    onLeave()
  }
  const quit = () => {
    if (!confirmQuit) { setConfirmQuit(true); setTimeout(() => setConfirmQuit(false), 3000); return }
    void arena.send({ type: 'give_up' })
  }
  const windowOpen = state.pending?.kind === 'window'
  const bestScore = (best.data || []).find(b => b.deck_id === arena.match?.deck_id)?.best || 0
  return (
    <div className={`arena-root arena-run ${device.overloading ? 'overload' : ''} ${windowOpen ? 'window-you' : ''}`}>
      <div className="arena-board run v3">
        <VoiceTop state={state} line={line} />
        <TopBar state={state} faces={faces} extra={<FocusToggle />} render={entry => logEntry(t, entry, state.cards, faces)} />
        <div className="arena-center">
          <Stage state={state} faces={faces} pendingCard={pendingCard} hit={hit} fx={fx}
            endsAt={endsAt} busy={busy} onChoose={arena.choose} idle="" />
          {!ended && picking && <OfferRow state={state} faces={faces} busy={busy} onPick={uid => arena.send({ type: 'pick', uid })} onHover={onHover} />}
          {!ended && (
            <span className="arena-banner">
              <b>{t('Pick {n}', { n: state.picks + (picking ? 1 : 0) })}</b>
              <span className="tag">{t('{n} left in the deck', { n: state.deck_count })}</span>
              {windowOpen && <span className="tag danger">{t('CUM WINDOW ×2')}</span>}
            </span>
          )}
        </div>
        <div className="arena-bottom">
          <RunMeter state={state} />
        </div>
        <div className="arena-right arena-run-side">
          {!ended && <PhaseQueue state={state} />}
          <div className="arena-run-best">
            <span>{t('Deck')} <b>{state.deck_count}</b></span>
            <span>{t('Played')} <b>{state.discard.length}</b></span>
            {bestScore > 0 && <span className="gold">{t('Best')} <b>{bestScore}</b></span>}
          </div>
          <div className="arena-pad run">
            {!ended && (
              <div className="arena-pad-small">
                <button type="button" className="arena-sbtn round" disabled={!picking || busy || state.redraws <= 0}
                  onClick={() => arena.send({ type: 'redraw' })} data-tip={t('Your SR+ Leader gives one free redraw per run')} aria-label={t('Redraw')}>
                  <RefreshCw size={20} /><span>{t('Redraw')}</span>{state.redraws > 0 && <em className="badge">{state.redraws}</em>}
                </button>
                <button type="button" className={`arena-sbtn round ${confirmQuit ? 'danger' : ''}`} onClick={quit} disabled={busy} aria-label={t('Give up')}>
                  <Flag size={20} /><span>{confirmQuit ? t('Sure?') : t('Give up')}</span>
                </button>
              </div>
            )}
            <div className="arena-pad-big">
              <button type="button" className={`arena-gbtn round edge ${state.heat >= 80 ? 'glow' : ''}`} onClick={arena.edge} data-tip={t('Edge (E): bank your Heat')}>
                <Hand size={26} /><span>{t('Edge')}</span><kbd>E</kbd>
              </button>
              <button type="button" className={`arena-gbtn round cum ${windowOpen ? 'glow' : ''}`} onClick={arena.cum} data-tip={t('Cum (C)')}>
                <Droplets size={26} /><span>{t('Cum')}</span><kbd>C</kbd>
              </button>
            </div>
          </div>
        </div>
      </div>
      <CardZoom zoom={hovered} faces={faces} state={state} />
      <FxCanvas />
      {ended && <RunResult state={state} rewards={arena.match.rewards} onLeave={leave} />}
    </div>
  )
}
