import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { arenaApi } from '../../lib/api'

// How long each hit's content stays on the stage (ms). Her attacks and the
// player's attacks use the same clock. Dares and climax windows run on their
// own timer from the server (pending.seconds).
const PHOTO_MS = { scene: 5000, hof: 6000, cosplay: 4500, collab: 3200, gallery: 2600 }
const VIDEO_MIN_MS = 4000
const VIDEO_MAX_MS = { scene: 12000, hof: 15000, cosplay: 9000, collab: 7000, gallery: 5000 }
const LINE_MS = 3800
const FX_MS = 1400
const WINDOW_PHOTO_MS = 5000
// Her turn is decided on the server in one go; the board plays it back one
// beat at a time so you can see it: a banner, each girl she summons, each
// attack before its content plays (ms per beat).
const BEAT_MS = { banner: 1500, summon: 1400, attack: 850, fluster: 1900 }
const PERF_FX_MS = 1500
// A flustered girl stays in her slot while the hit lands, then burns away there.
const FLUSTER_SHOW_MS = 700
const FLUSTER_BURN_MS = 1200

// Every turn change gets its banner, also when her turn ends on her last
// attack's content with nothing of hers left to show.
function beatOf(e) {
  if (e.event === 'her_turn') return { kind: 'banner', text: 'HER TURN', who: 'her', round: e.round }
  if (e.event === 'player_turn') return { kind: 'banner', text: 'YOUR TURN', who: 'you', round: e.round }
  if (e.event === 'summon' && e.who === 'her') return { kind: 'summon', uid: e.uid }
  if (e.event === 'board_attack' && e.who === 'her') return { kind: 'attack', uid: e.uid, target: e.target }
  return null
}

// One entry per event: its beat or null. A flustered girl gets a beat (her
// next move waits until she has burned away) only when something follows.
function beatPerEvent(events) {
  const list = events || []
  return list.map((e, i) => beatOf(e)
    || (e.event === 'flustered' && list.slice(i + 1).some(beatOf) ? { kind: 'fluster', uid: e.uid } : null))
}

function beatsFrom(events) {
  return beatPerEvent(events).filter(Boolean)
    .map((b, i) => ({ ...b, id: `${Date.now()}-${i}`, ms: BEAT_MS[b.kind] }))
}

// How long into this payload's beats each event happens (ms).
function beatDelays(events) {
  let t = 0
  return beatPerEvent(events).map(b => {
    const at = t
    if (b) t += BEAT_MS[b.kind]
    return at
  })
}

const STAMP_EVENTS = new Set(['super_effective', 'mirror_hit', 'dare_survived', 'dare_failed',
  'window_survived', 'holding_it', 'her_skipped', 'crown_clash', 'last_stand', 'dethroned_heal', 'unblockable'])

function hitDuration(role, file) {
  if (file?.is_video) {
    const seconds = Number(file.duration) || 8
    return Math.max(VIDEO_MIN_MS, Math.min(seconds * 1000, VIDEO_MAX_MS[role] || 10000))
  }
  return PHOTO_MS[role] || 4000
}

function errorText(error) {
  const detail = error?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map(d => d?.msg || String(d)).join('; ')
  return error?.message || 'Something went wrong'
}

// Owns one live match: server state, the stage timeline for whatever card is
// playing, her speech bubble, damage pops, and Edge/Cum.
// paused: the tutorial coach holds the stage (her attack waits for your Edge).
export function useArenaMatch(initial, { onPress, afterPhase, onEvents, paused = false } = {}) {
  const [match, setMatch] = useState(initial)
  const [faces] = useState(() => initial?.faces || {})
  const [line, setLine] = useState(initial?.line ? { ...initial.line, at: Date.now() } : null)
  const [lastLine, setLastLine] = useState(initial?.line || null)
  const [fx, setFx] = useState([])
  const [hit, setHit] = useState(0)
  const [busy, setBusy] = useState(false)
  const [beats, setBeats] = useState([])
  const [perfFx, setPerfFx] = useState([])
  const [bursts, setBursts] = useState([])
  const holding = beats.length > 0
  const busyRef = useRef(false)
  const queue = useRef(Promise.resolve())
  const timers = useRef([])
  const stageFile = useRef(null)
  const onPressRef = useRef(onPress)
  onPressRef.current = onPress
  const onEventsRef = useRef(onEvents)
  onEventsRef.current = onEvents
  const matchRef = useRef(match)
  matchRef.current = match
  const state = match?.state
  const pending = state?.pending
  const pendingCard = pending?.uid ? state.cards[pending.uid] : null
  // One key per play and stage. A window keeps its key when a block or a beg
  // changes its length, so its clock keeps running from the same start.
  const pendingKey = pending
    ? `${pending.kind || 'attack'}:${pending.uid || ''}:${pending.by}:${state.round}:${pending.stage || ''}`
    : null
  const started = useRef({ key: null, at: 0 })
  if (pendingKey !== started.current.key) started.current = { key: pendingKey, at: Date.now() }
  const timed = pending && (pending.kind === 'window' || pending.kind === 'milk' || pending.kind === 'clash' || (pending.kind === 'dare' && pending.stage === 'running'))
  const endsAt = timed ? started.current.at + pending.seconds * 1000 : null

  const absorb = useCallback(payload => {
    const before = matchRef.current?.state
    setMatch(prev => ({ ...prev, ...payload, faces: prev?.faces }))
    const queued = beatsFrom(payload.events)
    if (queued.length) setBeats(prev => [...prev, ...queued])
    // Damage on girls floats over the card; a flustered girl leaves with a stamp.
    const hits = (payload.events || []).filter(e => e.event === 'performer_hit')
      .map((e, i) => ({ id: `${Date.now()}-p${i}`, uid: e.uid, amount: e.amount, source: e.source }))
    if (hits.length) {
      setPerfFx(prev => [...prev, ...hits])
      const ids = new Set(hits.map(h => h.id))
      setTimeout(() => setPerfFx(prev => prev.filter(h => !ids.has(h.id))), PERF_FX_MS)
    }
    // The server already took a flustered girl off the board: keep a ghost of her
    // slot (where she stood) so the hit shows on her, then she burns away in place.
    const delays = beatDelays(payload.events)
    ;(payload.events || []).forEach((e, i) => {
      if (e.event !== 'flustered') return
      const field = before?.[e.who]?.field || []
      const index = field.findIndex(sl => sl.uid === e.uid)
      const slot = index >= 0 ? field[index] : null
      const id = `${Date.now()}-b${i}`
      setBursts(prev => [...prev, { id, uid: e.uid, who: e.who, slot, index, burning: false }])
      const burnAt = delays[i] + FLUSTER_SHOW_MS
      setTimeout(() => setBursts(prev => prev.map(g => (g.id === id ? { ...g, burning: true } : g))), burnAt)
      setTimeout(() => setBursts(prev => prev.filter(g => g.id !== id)), burnAt + FLUSTER_BURN_MS)
    })
    if (payload.line) { setLine({ ...payload.line, at: Date.now() }); setLastLine(payload.line) }
    if (payload.events?.length) onEventsRef.current?.(payload.events)
    const pops = (payload.events || []).filter(e => e.event === 'damage')
      .map((e, i) => ({ id: `${Date.now()}-${i}`, who: e.who, amount: e.amount, source: e.source }))
    const flags = (payload.events || []).filter(e => STAMP_EVENTS.has(e.event))
      .map((e, i) => ({ id: `${Date.now()}-f${i}`, flag: e.event }))
    if (pops.length || flags.length) {
      setFx(prev => [...prev, ...pops, ...flags])
      const ids = new Set([...pops, ...flags].map(p => p.id))
      setTimeout(() => setFx(prev => prev.filter(p => !ids.has(p.id))), FX_MS)
    }
  }, [])

  // The board can mount from cached data (returning to the page, a resumed
  // match), so always pull the live state once on mount.
  useEffect(() => {
    if (!initial?.id) return
    let alive = true
    arenaApi.match(initial.id).then(({ data }) => {
      if (alive) setMatch(prev => ({ ...prev, ...data, faces: prev?.faces || data.faces }))
    }).catch(() => {})
    return () => { alive = false }
  }, [initial?.id])

  // Actions run one at a time in order, so an Edge pressed mid-resolve can't race it.
  const send = useCallback((action) => {
    const id = match?.id
    if (!id) return Promise.resolve()
    queue.current = queue.current.then(async () => {
      busyRef.current = true
      setBusy(true)
      try {
        const { data } = await arenaApi.action(id, action)
        absorb(data)
        return data
      } catch (error) {
        toast.error(errorText(error))
        // The board may be behind the server (a reload mid-attack, a request
        // that landed after its tab closed), so pull the real state back in.
        try {
          const { data } = await arenaApi.match(id)
          setMatch(prev => ({ ...prev, ...data, faces: prev?.faces || data.faces }))
        } catch { /* keep what we have */ }
        return null
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    })
    return queue.current
  }, [match?.id, absorb])

  // One beat at a time; the stage waits until her turn has been shown.
  useEffect(() => {
    if (!beats.length) return undefined
    const timer = setTimeout(() => setBeats(prev => prev.slice(1)), beats[0].ms)
    return () => clearTimeout(timer)
  }, [beats])
  const wasHolding = useRef(false)
  if (wasHolding.current && !holding && pendingKey) started.current = { key: pendingKey, at: Date.now() }
  wasHolding.current = holding

  // Stage timeline: step through the playing card's hits, then resolve it.
  // Windows cycle her best files until their clock runs out; Dares hold the
  // card on the stage for their seconds; a choice waits for the player.
  const lastKey = useRef(null)
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    const newPlay = lastKey.current !== pendingKey
    lastKey.current = pendingKey
    if (newPlay) setHit(0)
    if (!pendingKey || holding || paused) return undefined
    // Warm the browser cache so each photo is ready when its hit comes up.
    if (newPlay) {
      const upcoming = (pending.kind === 'window' || pending.kind === 'milk') && !pendingCard ? (state.her?.best || []) : (pendingCard?.files || [])
      upcoming.filter(f => !f.is_video).forEach(f => { const img = new Image(); img.src = f.stage || f.url })
    }
    const n = pending.n
    const resolve = () => { void send({ type: 'resolve', n }) }
    if (pending.kind === 'window' || pending.kind === 'milk') {
      const files = pendingCard?.files?.length ? pendingCard.files : (state.her?.best || [])
      let i = 0
      const step = () => {
        const file = files.length ? files[i % files.length] : null
        const ms = file?.is_video ? hitDuration('scene', file) : WINDOW_PHOTO_MS
        timers.current.push(setTimeout(() => { i += 1; setHit(i); step() }, ms))
      }
      if (files.length > 1) step()
      timers.current.push(setTimeout(resolve, Math.max(0, endsAt - Date.now())))
      return () => { timers.current.forEach(clearTimeout); timers.current = [] }
    }
    // A choice or a Cover pick waits for the player.
    if (pending.stage === 'choose' || pending.stage === 'cover') return undefined
    if (pending.kind === 'dare' || pending.kind === 'clash') {
      timers.current.push(setTimeout(resolve, Math.max(0, endsAt - Date.now())))
      return () => { timers.current.forEach(clearTimeout); timers.current = [] }
    }
    if (!pendingCard) return undefined
    const files = pendingCard.files || []
    const count = Math.max(1, pending.hits?.length || 0)
    let elapsed = 0
    for (let i = 0; i < count; i += 1) {
      const file = files.length ? files[i % files.length] : null
      if (i > 0) timers.current.push(setTimeout(() => setHit(i), elapsed))
      elapsed += hitDuration(pendingCard.role, file)
    }
    timers.current.push(setTimeout(resolve, elapsed))
    return () => { timers.current.forEach(clearTimeout); timers.current = [] }
    // pendingKey identifies the play; a window's length can change mid-play.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, pending?.seconds, holding, paused])

  const stageFiles = (pending?.kind === 'window' || pending?.kind === 'milk') && !pendingCard ? (state.her?.best || []) : (pendingCard?.files || [])
  const currentFile = stageFiles.length ? stageFiles[hit % stageFiles.length] : null
  if (currentFile) stageFile.current = currentFile

  // The device reacts on the press itself; after the match a press also
  // carries which punishment or finish is running.
  const press = useCallback(type => {
    onPressRef.current?.(type)
    return send({
      type, hit, image_id: stageFile.current?.id ?? null, ...(afterPhase?.current ? { phase: afterPhase.current } : {}),
    })
  }, [send, hit, afterPhase])
  const edge = useCallback(() => press('edge'), [press])
  const cum = useCallback(() => press('cum'), [press])
  const moment = useCallback(event => send({ type: 'moment', event }), [send])
  const choose = useCallback(pattern => send({ type: 'choose', pattern }), [send])
  const openWindow = useCallback(() => send({ type: 'open_window' }), [send])
  const taunt = useCallback(index => send({ type: 'taunt', index }), [send])
  const hofPower = useCallback(ability => send({ type: 'hof', ability }), [send])
  const clash = useCallback((uid, pattern) => send({ type: 'clash', uid, pattern }), [send])
  // extra: { target } for an aimed effect (rules §4.6)
  const play = useCallback((uid, extra = {}) => send({ type: 'play', uid, ...extra }), [send])
  const attack = useCallback((uid, target) => send({ type: 'attack', uid, target: target || null }), [send])
  // counter: uid is a Counter card from your hand instead of a girl on your board
  const cover = useCallback((uid, counter = false) => send({ type: counter ? 'counter' : 'cover', uid: uid || null }), [send])
  const endTurn = useCallback(() => send({ type: 'end_turn' }), [send])
  const surrender = useCallback(() => send({ type: 'surrender' }), [send])
  const setStageFile = useCallback(file => { stageFile.current = file }, [])

  // E = Edge, C = Cum. Ignored while typing in a field.
  useEffect(() => {
    const onKey = event => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return
      if (event.code === 'KeyE') { event.preventDefault(); void edge() }
      if (event.code === 'KeyC') { event.preventDefault(); void cum() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [edge, cum])

  const lineVisible = line && Date.now() - line.at < LINE_MS ? line : null
  useEffect(() => {
    if (!line) return undefined
    const timer = setTimeout(() => setLine(current => (current === line ? null : current)), LINE_MS)
    return () => clearTimeout(timer)
  }, [line])

  return {
    match, state, faces, line: lineVisible, lastLine, fx, hit, busy, pending, pendingCard, currentFile, endsAt,
    beats, holding, perfFx, bursts,
    play, endTurn, edge, cum, surrender, setStageFile, moment, choose, openWindow, taunt, send, hofPower, clash, attack, cover,
  }
}
