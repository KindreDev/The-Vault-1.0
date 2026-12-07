import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useT } from '../../i18n'
import { playSound, setSoundOn, soundForEvents, soundOn } from './arenaSound'
import { arenaDevice } from './arenaDevice'
import { useArenaDevice } from './useArenaDevice'
import { useArenaMatch } from './useArenaMatch'
import ActionBar, { EndTurnButton } from './board/ActionBar'
import CardZoom from './board/CardZoom'
import FocusToggle from './board/FocusToggle'
import HowToPlay from './board/HowToPlay'
import { EnergyGems, HerTop, PlayerStats } from './board/Portraits'
import ResultOverlay from './board/ResultOverlay'
import BoardMat from './board/BoardMat'
import { HandFan } from './board/Rows'
import { LeaderMini, Piles } from './board/SidePanels'
import TargetArrow from './board/TargetArrow'
import TopBar from './board/TopBar'
import FxCanvas from './board/Fx'
import { useBoardFx } from './board/useBoardFx'
import './board/board.css'
import Stage from './board/Stage'
import TutorialCoach from './board/TutorialCoach'

// The battle board (rules §10.2): her on top, her board and yours flanking a
// tall stage, the hand peeking up from the bottom, log and device on the left,
// piles, preview and buttons on the right.
export default function Board({ initial, onLeave, onRematch, collection = [], decks = [] }) {
  const t = useT()
  const qc = useQueryClient()
  const pressRef = useRef(null)
  const afterPhase = useRef(null)
  const [coachPause, setCoachPause] = useState(false)
  const arena = useArenaMatch(initial, {
    onPress: type => pressRef.current?.(type), afterPhase, paused: coachPause,
    onEvents: events => {
      const name = soundForEvents(events)
      if (name) playSound(name)
      // Breather (rules §4.6): the device stops for its seconds.
      for (const e of events) if (e.event === 'heal' && e.seconds && e.who === 'player') arenaDevice.hold(e.seconds * 1000)
    },
  })
  const [sound, setSound] = useState(soundOn)
  const device = useArenaDevice({ state: arena.state, pendingCard: arena.pendingCard, moment: arena.moment, rewards: arena.match?.rewards })
  pressRef.current = device.onPress
  afterPhase.current = device.afterPhase
  const { state, faces, line, fx, hit, busy, pendingCard, endsAt } = arena
  const [zoom, setZoom] = useState(null)
  const onHover = useCallback((card, rect, hand = false) => setZoom(card ? { card, rect, hand } : null), [])
  // Anything that happens can move or remove the hovered card without a mouseleave.
  const logLength = arena.state?.log?.length
  useEffect(() => { setZoom(null) }, [logLength])
  const [confirmSurrender, setConfirmSurrender] = useState(false)
  const [picked, setPicked] = useState(null)
  const [lunging, setLunging] = useState(null)
  const [scriptOn, setScriptOn] = useState(false)
  // Playing a card that aims at someone (rules §4.6): pick the target first, then it's sent.
  const [flow, setFlow] = useState(null)        // { uid, mode: 'aim' }
  useEffect(() => {
    if (!flow) return undefined
    const key = e => { if (e.key === 'Escape') setFlow(null) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [flow])
  const saidScript = useRef(false)
  const windowOpen = state?.pending?.kind === 'window'
  // A heartbeat runs under every climax window (rules §10.10).
  useEffect(() => {
    if (!windowOpen) return undefined
    playSound('heartbeat')
    const id = setInterval(() => playSound('heartbeat'), 900)
    return () => clearInterval(id)
  }, [windowOpen])
  // Impact effects: hit-stop, sparks, numbers, flashes, slams (board/useBoardFx.js).
  const shake = useBoardFx({ state: arena.state, perfFx: arena.perfFx, bursts: arena.bursts })
  const onScript = useCallback(on => {
    setScriptOn(on)
    if (on && !saidScript.current) { saidScript.current = true; arena.moment('finish_script') }
    // arena.moment is stable for this match
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!state) return null
  const palette = state.opponent.palette
  const toggleSound = () => { setSoundOn(!sound); setSound(!sound) }
  const ended = state.phase === 'ended'
  const won = state.result?.winner === 'player'
  const yourTurn = state.phase === 'player' && !state.pending
  // A loss punishment (milking, Ruin, tease) plays her best content while the device works on you.
  const punishing = ended && !won && device.after && device.after.kind !== 'finish' && !device.after.ended
  const finish = ended && won ? arena.match.rewards?.finish : (punishing && state.her?.best?.length ? state.her.best : null)
  // A played or discarded card unmounts without a mouseleave: drop its zoom.
  // The girl you picked to attack with, while she can still attack.
  const attacker = picked && yourTurn && (state.attackers || []).includes(picked) ? picked : null
  const attackWith = target => {
    const uid = attacker
    setPicked(null)
    if (!uid) return
    setLunging(uid)
    setTimeout(() => setLunging(l => (l === uid ? null : l)), 420)
    void arena.attack(uid, target)
  }
  const aimFor = uid => state.aim?.[uid] || []
  const startPlay = uid => {
    setPicked(null)
    if (flow?.uid === uid) { setFlow(null); return undefined }        // click the card again: cancel
    if (aimFor(uid).length) { setFlow({ uid, mode: 'aim' }); return undefined }
    setFlow(null)
    return arena.play(uid)
  }
  const pickSlot = slotUid => {
    if (!flow) return
    setFlow(null)
    void arena.play(flow.uid, { target: slotUid })
  }
  const flowLive = flow && yourTurn && state.player.hand.includes(flow.uid) ? flow : null
  const aimKind = flowLive && aimFor(flowLive.uid)
  const aimMine = aimKind && aimKind.every(u => state.player.field.some(sl => sl.uid === u))
  const pickYou = flowLive && aimMine ? { mode: 'aim', uids: new Set(aimKind), onPick: pickSlot } : null
  const pickHer = flowLive && !aimMine ? { mode: 'aim', uids: new Set(aimKind), onPick: pickSlot } : null
  const zoomLive = zoom && state.cards[zoom.card.uid] && (!zoom.hand || state.player.hand.includes(zoom.card.uid)) ? zoom : null

  const leave = () => {
    for (const key of ['arena-history', 'arena-opponents', 'arena-collection', 'arena-summary']) qc.invalidateQueries({ queryKey: [key] })
    onLeave()
  }
  const surrender = () => {
    if (!confirmSurrender) { setConfirmSurrender(true); setTimeout(() => setConfirmSurrender(false), 3000); return }
    void arena.surrender()
  }

  return (
    <div className={`arena-root ${windowOpen ? `window-${state.pending.by === 'her' ? 'her' : 'you'}` : ''} ${shake}`}
      style={palette ? { '--arena-her': palette.primary, '--arena-her-2': palette.secondary } : undefined}>
      <div className="arena-board v3">
        <HerTop state={state} line={line} targetable={Boolean(attacker && state.targets?.face)} onTarget={() => attackWith(null)}
          leader={<LeaderMini side="her" state={state} faces={faces} onHover={onHover} />} />
        <TopBar state={state} faces={faces} sound={sound} onToggleSound={toggleSound} extra={<><HowToPlay /><FocusToggle /></>} />
        <div className="arena-center">
          <BoardMat state={state} faces={faces} onHover={onHover} selected={attacker} onSelect={setPicked} onTarget={attackWith}
            beats={arena.beats} perfFx={arena.perfFx} bursts={arena.bursts} youLunge={lunging} pickHer={pickHer} pickYou={pickYou} />
          <Stage state={state} faces={faces} pendingCard={pendingCard} hit={hit} fx={fx}
            endsAt={endsAt} busy={busy} onChoose={arena.choose} onHofPower={arena.hofPower}
            finish={finish} finishScripted={won} onFinishFile={arena.setStageFile} onScript={onScript} onCover={arena.cover}
            overlay holding={arena.holding} />
          <Piles side="her" state={state} faces={faces} onHover={onHover} />
          <Piles side="you" state={state} faces={faces} onHover={onHover} />
          <EndTurnButton state={state} busy={busy} onEndTurn={arena.endTurn} />
          {!ended && (!state.pending || arena.holding) && (
            <span className="arena-banner">
              <b>{t('Round {n}', { n: state.round })}</b>
              <span className={yourTurn ? 'you' : state.pending?.by === 'player' ? 'you' : 'her'}>
                {yourTurn ? t('Your turn') : state.pending?.by === 'player' ? t('Your move') : t('Her turn')}
              </span>
              {state.player.override && <span className="tag">{t(state.player.override.action === 'calm' ? 'Calm' : 'Shift')} ×{state.player.override.turns}</span>}
              {state.skip_her > 0 && <span className="tag">{t('Free turn')}</span>}
              {state.round >= 13 && <span className="tag danger">{t('Sudden death')}</span>}
              {flowLive && (
                <span className="tag pick flow">
                  {aimMine ? t('Pick one of your cards') : t('Pick the opponent’s card to aim at')}
                  <button type="button" onClick={() => setFlow(null)}>{t('Cancel')}</button>
                </span>
              )}
              {attacker && <span className="tag pick">{state.targets?.face ? t('Pick a target: her or one of her girls') : t('A Bratty girl is in the way')}</span>}
            </span>
          )}
        </div>
        <div className="arena-bottom">
          <EnergyGems big energy={state.player.energy} max={state.player.max_energy || 0} />
          <HandFan state={state} faces={faces} onPlay={startPlay} onHover={onHover} disabled={busy || !yourTurn} active={flowLive?.uid} />
          <div className="arena-you-wrap">
            <LeaderMini side="you" state={state} faces={faces} onHover={onHover} width={84} />
            <PlayerStats state={state} />
          </div>
          <ActionBar state={state} faces={faces} busy={busy} onEdge={arena.edge} onCum={arena.cum}
            onSurrender={surrender} onClimax={arena.openWindow} onTaunt={arena.taunt} onClash={arena.clash}
            confirmSurrender={confirmSurrender} />
        </div>
      </div>
      <TargetArrow uid={attacker} />
      <FxCanvas />
      <CardZoom zoom={zoomLive} faces={faces} energy={state.player.energy} state={state} />
      {state.tutorial && (!ended || won) && <TutorialCoach state={state} picked={attacker} onPause={setCoachPause} />}
      {ended && (
        <ResultOverlay state={state} rewards={arena.match.rewards} device={device}
          onLeave={leave} onCum={arena.cum} matchId={arena.match.id} collection={collection} onRematch={onRematch} decks={decks} scriptOn={scriptOn} />
      )}
    </div>
  )
}
