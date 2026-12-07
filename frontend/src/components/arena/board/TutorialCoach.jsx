import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { GraduationCap } from 'lucide-react'
import { useT } from '../../../i18n'
import ModalLayer from '../../ModalLayer'

// The guided first match (services/arena/tutorial.py). One step at a time:
// everything is dimmed and blocked except the thing to press next, with a
// short line on what it does. Steps follow the real match state, so the coach
// moves on the moment you do the thing. E and C always work (rules §3).

const PAD = 8

// Each step: target (CSS selector, or null for a centred card), text, and
// either `next` (a Next button) or `done(state, ctx)`. `when` gates a step;
// `free` steps are a hint bubble without the mask (her turn, free play).
function buildSteps(cards) {
  const uid = slot => cards[slot]
  const inField = (s, slot) => s.player.field.some(f => f.uid === uid(slot))
  const inHand = (s, slot) => s.player.hand.includes(uid(slot))
  const playerAttacked = (s, round) => s.log.some(e => e.kind === 'attack' && e.who === 'player' && e.r === round)
  const myTurn = s => s.phase === 'player' && !s.pending
  const herAttackPlaying = s => s.pending && s.pending.by === 'her' && s.pending.kind === 'attack' && s.pending.stage !== 'cover'
    && s.pending.cut_from == null && !s.pending.cut && s.player.blocks > 0
  const attackStep = (id, round) => ({
    id, when: s => myTurn(s) && s.round >= round && s.attackers?.length > 0,
    target: (s, ctx) => (ctx.picked ? '[data-coach="her"]' : `[data-uid="${s.attackers[0]}"]`),
    text: (s, ctx) => (ctx.picked ? 'Now click her portrait to hit her.' : 'Your girl is awake. Click her to attack.'),
    done: s => playerAttacked(s, s.round) || !s.attackers?.length,
  })
  const endStep = (id, round) => ({
    id, when: s => myTurn(s) && s.round === round, target: '.arena-gbtn.end',
    text: 'End your turn.', done: s => s.phase !== 'player' || s.round > round,
  })
  return [
    { id: 'welcome', target: null, next: true,
      text: s => `Welcome to the Arena. You fight ${s.opponent.name} with your own cards while the device works on you. Break her Stamina to 0 and you win. Cum at the wrong moment and you lose. This first match is a lesson: she's soft and you can't lose it.` },
    { id: 'her', target: '[data-coach="her"]', next: true, text: 'Her Stamina. Get it to 0.' },
    { id: 'you', target: '[data-coach="you"]', next: true, text: 'Your Stamina and your blocks. Blocks soften her attacks when you Edge.' },
    { id: 'energy', target: '[data-coach="energy"]', next: true, text: 'Energy. 1 on turn 1, one more every turn. The number on a card is what it costs.' },
    { id: 'play-a', when: s => myTurn(s), target: () => `[data-uid="${uid('A')}"]`, done: s => inField(s, 'A'),
      text: 'Play this girl. Girls stay on the board and fight for you.' },
    { id: 'warming', when: s => inField(s, 'A'), target: () => `[data-uid="${uid('A')}"]`, next: true,
      text: 'She lands warming up: she attacks from your next turn, but she can already Cover you.' },
    endStep('end-1', 1),
    { id: 'watch-1', free: true, when: s => s.phase === 'her', done: s => s.round >= 2 && s.phase === 'player',
      text: 'Her turn. Watch what she does.' },
    attackStep('attack-1', 2),
    { id: 'play-c', when: s => myTurn(s) && inHand(s, 'C'), target: () => `[data-uid="${uid('C')}"]`, done: s => !inHand(s, 'C'),
      text: 'Play another girl. More girls, more attacks.' },
    endStep('end-2', 2),
    { id: 'cover', urgent: true, when: s => s.pending?.stage === 'cover', target: '.arena-cover', done: s => s.pending?.stage !== 'cover',
      text: 'She attacks! Cover with one of your girls, or let the hit land on you. A girl who survives gets Heated: her next attack ×1.5.' },
    { id: 'edge', urgent: true, when: herAttackPlaying, target: '.arena-gbtn.edge', pause: true,
      done: s => !s.pending || s.pending.cut != null || s.pending.cut_from != null,
      text: s => `Her attack is playing. Press Edge (or E) now: you block and the rest of the hit is halved. You have ${s.player.blocks} blocks. Edge on your own turn costs 1 energy instead.` },
    { id: 'watch-2', free: true, when: s => s.phase === 'her' && s.round === 2, done: s => s.round >= 3 && s.phase === 'player',
      text: 'Each attack drains a girl\'s Composure, hers too. At 0 she\'s flustered and leaves.' },
    { id: 'gallery', when: s => myTurn(s) && s.round >= 3 && inHand(s, 'B'), target: () => `[data-uid="${uid('B')}"]`, done: s => !inHand(s, 'B'),
      text: 'Galleries are Skills: a photo dump that hits once, then goes to the discard pile. Play it.' },
    { id: 'gallery-watch', free: true, when: s => s.pending?.uid === uid('B'), done: s => s.pending?.uid !== uid('B'),
      text: 'Every photo is a hit. Edge here would halve your own damage.' },
    attackStep('attack-2', 3),
    endStep('end-3', 3),
    { id: 'shift', when: s => myTurn(s) && s.round >= 4 && inHand(s, 'D'), target: () => `[data-uid="${uid('D')}"]`, done: s => !inHand(s, 'D'),
      text: 'Some Scenes flip into Skills each match. This one is a Shift: you pick the device pattern for her next attack, and it hits 25% softer. Play it.' },
    { id: 'shift-pick', urgent: true, when: s => s.pending?.stage === 'choose', target: '.arena-picker', done: s => s.pending?.stage !== 'choose',
      text: 'Pick a speed and a zone, then Lock it in.' },
    attackStep('attack-3', 4),
    { id: 'taunt', when: s => myTurn(s) && s.round >= 4 && !s.player.taunted, target: '.arena-taunts|.arena-taunt-anchor',
      done: s => s.player.taunted, text: 'Taunt her, once a turn. Works: she turns soft, horny or angry. Fails: you lose 3 Stamina. Try one.' },
    { id: 'climax', urgent: true, when: s => s.can_open_window, target: '.arena-sbtn.climax', done: s => s.pending?.kind === 'window' || !s.can_open_window,
      text: 'She\'s under 25 Stamina. Open your climax window.' },
    { id: 'cum', urgent: true, when: s => s.pending?.kind === 'window' && s.pending.by === 'player', target: '.arena-gbtn.cum',
      done: s => s.pending?.kind !== 'window' || !!s.result,
      text: '20 seconds. Cum inside it and you win. Edge first to hold it and hit harder. Press Cum (or C) when you are really cumming.' },
    { id: 'keep-going', free: true, repeat: true, when: s => !s.result && myTurn(s) && !s.can_open_window,
      done: s => s.can_open_window || !!s.result,
      text: 'Keep hitting her: play cards, attack, End turn. Under 25 Stamina your climax window opens.' },
    { id: 'won', urgent: true, place: 'top', when: s => s.result?.winner === 'player', target: '.arena-gameover .row', next: true,
      text: 'You won. Her best content plays as your reward finish; the chips set the device. Real wins also give you a card from her deck and credits. Leave when you are done.' },
  ]
}

function useRect(selector) {
  const [rect, setRect] = useState(null)
  useLayoutEffect(() => {
    if (!selector) { setRect(null); return undefined }
    // "a|b": the first one on screen (the taunt menu once it is open, else its button)
    const read = () => {
      const el = selector.split('|').map(sel => document.querySelector(sel)).find(Boolean)
      const r = el?.getBoundingClientRect()
      setRect(prev => {
        if (!r || r.width === 0) return null
        if (prev && Math.abs(prev.x - r.x) < 1 && Math.abs(prev.y - r.y) < 1 && Math.abs(prev.width - r.width) < 1 && Math.abs(prev.height - r.height) < 1) return prev
        return { x: r.x, y: r.y, width: r.width, height: r.height }
      })
    }
    read()
    const id = setInterval(read, 200)
    return () => clearInterval(id)
  }, [selector])
  return rect
}

export default function TutorialCoach({ state, picked, onPause, onFinish }) {
  const t = useT()
  const cards = state.tutorial?.cards || {}
  const steps = useMemo(() => buildSteps(cards), [cards])
  const [passed, setPassed] = useState(() => new Set())
  const ctx = { picked }
  // The first step not passed yet whose moment has come; a prompt on screen
  // (Cover, Edge, a pick, the climax) goes first because the game waits on it.
  const open = steps.filter(s => (s.repeat || !passed.has(s.id)) && (!s.when || s.when(state, ctx)))
  const current = open.find(s => s.urgent) || open[0] || null

  // A step passes once its goal is met, even if an animation hid it meanwhile
  // (attacking starts a stage play, so the step is not on screen when it's done).
  const shown = useRef(new Set())
  if (current) shown.current.add(current.id)
  useEffect(() => {
    const done = steps.filter(st => !st.next && !st.repeat && shown.current.has(st.id) && !passed.has(st.id) && st.done?.(state, ctx))
    if (done.length) setPassed(p => { const n = new Set(p); done.forEach(st => n.add(st.id)); return n })
  })
  const pause = !!(current?.pause && !current.done?.(state, ctx))
  useEffect(() => { onPause?.(pause) }, [pause, onPause])
  useEffect(() => () => onPause?.(false), [onPause])

  const target = current && !current.free
    ? (typeof current.target === 'function' ? current.target(state, ctx) : current.target) : null
  const rect = useRect(target)
  const [cumNote, setCumNote] = useState(false)
  const cums = state.stats?.cums || 0
  const cumsSeen = useRef(cums)
  useEffect(() => {
    if (cums > cumsSeen.current && !state.result) setCumNote(true)
    cumsSeen.current = cums
  }, [cums, state.result])

  if (!current) return null
  const text = typeof current.text === 'function' ? current.text(state, ctx) : current.text
  const next = () => {
    setPassed(p => new Set(p).add(current.id))
    if (current.id === 'won') onFinish?.()
  }
  const bubble = (
    <motion.div key={current.id} className={`tut-bubble ${current.free ? 'free' : ''}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      style={bubblePos(rect, current)}>
      <span className="tut-tag"><GraduationCap size={16} /> {t('Tutorial')}</span>
      <p>{t(text)}</p>
      {cumNote && <p className="tut-note">{t('That cum would end a real match. Here the lesson keeps going.')}</p>}
      {current.next && <button type="button" className="tut-next" onClick={next}>{t(current.id === 'won' ? 'Got it' : 'Next')}</button>}
    </motion.div>
  )
  if (current.free) return <div className="tut-free-wrap">{bubble}</div>
  const hole = rect ? { x: rect.x - PAD, y: rect.y - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null
  return (
    <ModalLayer>
      <div className="tut-layer" onMouseDown={e => e.stopPropagation()}>
        {hole ? (
          <>
            <i className="tut-mask" style={{ left: 0, top: 0, width: '100vw', height: Math.max(0, hole.y) }} />
            <i className="tut-mask" style={{ left: 0, top: hole.y + hole.h, width: '100vw', bottom: 0 }} />
            <i className="tut-mask" style={{ left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h }} />
            <i className="tut-mask" style={{ left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h }} />
            <i className="tut-ring" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} />
          </>
        ) : <i className="tut-mask" style={{ inset: 0 }} />}
        {bubble}
      </div>
    </ModalLayer>
  )
}

// Beside the hole: above it when there is room, else below; centred when there is no target.
function bubblePos(rect, step) {
  if (step.free) return undefined
  if (step.place === 'top') return { left: '50%', top: 72, transform: 'translateX(-50%)' }
  if (!rect) return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
  const width = 380
  const left = Math.max(16, Math.min(window.innerWidth - width - 16, rect.x + rect.width / 2 - width / 2))
  if (rect.y > 240) return { left, bottom: window.innerHeight - rect.y + PAD + 14, width }
  return { left, top: rect.y + rect.height + PAD + 14, width }
}
