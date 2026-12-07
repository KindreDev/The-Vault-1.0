import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import toast from 'react-hot-toast'
import { GraduationCap } from 'lucide-react'
import { useT } from '../i18n'
import { arenaApi } from '../lib/api'
import { useVaultStore } from '../store/vault'
import Board from '../components/arena/Board'
import DeckBuilder from '../components/arena/DeckBuilder'
import EdgeRunTab from '../components/arena/EdgeRunTab'
import History from '../components/arena/History'
import MatchSetup, { VsScreen } from '../components/arena/MatchSetup'
import OpponentSelect from '../components/arena/OpponentSelect'
import QuickMatch from '../components/arena/QuickMatch'
import RankedTab from '../components/arena/RankedTab'
import RunBoard from '../components/arena/RunBoard'
import HubHeader from '../components/arena/hub/HubHeader'
import ModeNav from '../components/arena/hub/ModeNav'
import ConfirmDialog from '../components/arena/hub/ConfirmDialog'
import ArenaTips from '../components/arena/hub/ArenaTips'
import ArenaTilt, { Embers } from '../components/arena/hub/ArenaTilt'
import { defaultFlip, useMatchPrefs } from '../components/arena/hub/matchPrefs'
import '../components/arena/arena.css'
import '../components/arena/hub/hub.css'

// Arena: card battles against your creators (docs/ARENA_RULES.md).
// An unfinished match always takes over the page until it ends.
export default function Arena() {
  const t = useT()
  const qc = useQueryClient()
  // The Arena runs like a game client: full screen, the Vault menu hidden (the
  // panel button in the header or on the board brings it back).
  const setArenaFocus = useVaultStore(s => s.setArenaFocus)
  useEffect(() => { setArenaFocus(true) }, [setArenaFocus])
  const [picked, setPicked] = useState(null)
  const [starting, setStarting] = useState(false)
  const [vs, setVs] = useState(null)
  const vsRef = useRef(null)
  const [live, setLive] = useState(null)
  // Leaving the deck builder with unsaved changes asks first.
  const [tab, setTabNow] = useState('quick')
  const deckDirty = useRef(false)
  const onDeckDirty = useCallback(d => { deckDirty.current = d }, [])
  const [leaving, setLeaving] = useState(null)
  const setTab = next => {
    if (tab === 'decks' && next !== 'decks' && deckDirty.current) setLeaving(next)
    else setTabNow(next)
  }

  const active = useQuery({ queryKey: ['arena-active'], queryFn: () => arenaApi.activeMatch().then(r => r.data), staleTime: 0 })
  const decks = useQuery({ queryKey: ['arena-decks'], queryFn: () => arenaApi.decks().then(r => r.data) })
  const opponents = useQuery({ queryKey: ['arena-opponents'], queryFn: () => arenaApi.opponents().then(r => r.data), staleTime: 60000 })
  const collection = useQuery({ queryKey: ['arena-collection'], queryFn: () => arenaApi.collection().then(r => r.data),
    enabled: tab !== 'history' || !!picked || !!live, staleTime: 60000 })
  const history = useQuery({ queryKey: ['arena-history'], queryFn: () => arenaApi.history().then(r => r.data), enabled: tab === 'history' })
  const loadout = useMatchPrefs(decks.data || [])
  const byId = useMemo(() => Object.fromEntries((collection.data || []).map(c => [c.card_id, c])), [collection.data])

  const start = async (deckId, difficulty, flipCardId = null, stake = null, opponentId = null, quiet = false) => {
    setStarting(true)
    try {
      const { data } = await arenaApi.startMatch({
        deck_id: deckId, opponent_id: opponentId ?? picked.id, difficulty, flip_card_id: flipCardId,
        stake_card_ids: stake?.allIn ? [] : (stake?.cards || []), all_in: !!stake?.allIn,
      })
      setPicked(null)
      vsRef.current = data
      setVs(data)
      return true
    } catch (error) {
      if (!quiet) toast.error(error?.response?.data?.detail || t('Could not start the match'))
      return false
    } finally {
      setStarting(false)
    }
  }
  const vsDone = useCallback(() => {
    if (vsRef.current) setLive(vsRef.current)
    vsRef.current = null
    setVs(null)
  }, [])
  const leave = () => {
    qc.setQueryData(['arena-active'], null)
    qc.invalidateQueries({ queryKey: ['arena-settings'] })
    for (const key of ['arena-ranked-me', 'arena-ranked-standings', 'arena-ranked-feed', 'arena-ranked-opponents', 'arena-decks']) {
      qc.invalidateQueries({ queryKey: [key] })
    }
    setLive(null)
  }
  const startRanked = async (call, payload) => {
    setStarting(true)
    try {
      const { data } = await call(payload)
      vsRef.current = data
      setVs(data)
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('Could not start the match'))
    } finally {
      setStarting(false)
    }
  }
  const prefs = useQuery({ queryKey: ['arena-settings'], queryFn: () => arenaApi.settings().then(r => r.data), staleTime: 60000 })
  const startTutorial = async () => {
    setStarting(true)
    try {
      const { data } = await arenaApi.startTutorial()
      setLive(data)
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('Could not start the tutorial'))
    } finally {
      setStarting(false)
    }
  }
  const skipTutorial = async () => {
    try {
      const { data } = await arenaApi.saveSettings({ tutorial_done: true })
      qc.setQueryData(['arena-settings'], data)
    } catch { /* the banner just stays */ }
  }
  const startRun = async (deckId, voice) => {
    setStarting(true)
    try {
      const { data } = await arenaApi.startRun({ deck_id: deckId, voice })
      setLive(data)
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('Could not start the run'))
    } finally {
      setStarting(false)
    }
  }

  const resumed = !live && !vs && active.data ? active.data : null
  const current = live || resumed
  if (current?.mode === 'run') return <><ArenaTips /><RunBoard key={current.id} initial={current} onLeave={leave} /></>
  if (current) return <><ArenaTips /><Board key={current.id} initial={current} onLeave={leave} collection={collection.data || []} decks={decks.data || []}
    onRematch={data => { qc.setQueryData(['arena-active'], null); setLive(data) }} /></>

  const deckList = decks.data || []
  const ready = deckList.filter(d => d.validation?.valid).length
  const fightable = (opponents.data || []).filter(o => o.fightable).length
  const counts = {
    custom: opponents.data ? t('{n} girls waiting', { n: fightable }) : null,
    decks: decks.data ? t('{ready} of {n} ready', { ready, n: deckList.length }) : null,
  }
  return (
    <div className="arena-root arena-hub ah-hub">
      <ArenaTips />
      <ArenaTilt />
      <Embers />
      <HubHeader onRanked={() => setTab('ranked')} onTutorial={startTutorial} />
      {prefs.data && !prefs.data.tutorial_done && (
        <div className="ah-tut-banner">
          <GraduationCap size={34} />
          <div>
            <b>{t('New to the Arena?')}</b>
            <span>{t('She goes easy on you for one match.')}</span>
          </div>
          <button type="button" className="ah-fight small gold" onClick={startTutorial} disabled={starting}>{t('Play the tutorial')}</button>
          <button type="button" className="ah-btn ghost" onClick={skipTutorial}>{t('Skip')}</button>
        </div>
      )}
      <ModeNav mode={tab} onChange={setTab} counts={counts} />
      <motion.div key={tab} className="ah-tab" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: 'easeOut' }}>
        {tab === 'quick' && (
          opponents.isLoading ? <RosterLoading />
            : <QuickMatch opponents={opponents.data || []} prefs={loadout} collection={collection.data || []} starting={starting}
              onStart={(opponentId, deckId, difficulty, quiet) => start(deckId, difficulty, null, null, opponentId, quiet)} onEditDecks={() => setTab('decks')} />
        )}
        {tab === 'custom' && (
          opponents.isLoading ? <RosterLoading />
            : <OpponentSelect opponents={opponents.data || []} prefs={loadout} byId={byId} onSetup={setPicked}
              onFight={o => start(loadout.deckId, loadout.difficulty, defaultFlip(loadout.deck, byId), null, o.id)} />
        )}
        {tab === 'ranked' && (
          <RankedTab decks={decks.data || []} collection={collection.data || []} starting={starting}
            onStartRanked={(deckId, opponentId) => startRanked(arenaApi.rankedStart, { deck_id: deckId, opponent_id: opponentId })}
            onStartPromotion={(deckId, offering) => startRanked(arenaApi.rankedPromotion, { deck_id: deckId, offering_card_ids: offering })} />
        )}
        {tab === 'run' && <EdgeRunTab decks={decks.data || []} collection={collection.data || []} starting={starting} onStart={startRun} onEditDecks={() => setTab('decks')} />}
        {tab === 'decks' && <DeckBuilder decks={decks.data || []} collection={collection.data || []} loading={collection.isLoading} onDirtyChange={onDeckDirty} />}
        {leaving && <ConfirmDialog title="Unsaved changes" body="Your changes to this deck are not saved." confirm="Discard changes" danger
          onConfirm={() => { deckDirty.current = false; setTabNow(leaving); setLeaving(null) }} onCancel={() => setLeaving(null)} />}
        {tab === 'history' && (history.isLoading ? <div className="arena-empty">{t('Loading your matches…')}</div> : <History data={history.data} />)}
      </motion.div>
      {picked && (
        <MatchSetup opponent={picked} decks={decks.data || []} prefs={loadout} collection={collection.data || []} starting={starting} onStart={start}
          onClose={() => setPicked(null)} onEditDecks={() => { setPicked(null); setTab('decks') }} />
      )}
      {vs && <VsScreen match={vs} onDone={vsDone} />}
      {starting && !vs && (
        <div className="arena-starting" role="status" aria-live="polite">
          <span className="spinner" /><b>{t('Shuffling decks…')}</b>
        </div>
      )}
    </div>
  )
}

// Placeholder tiles while the creators load, so the page keeps its shape.
function RosterLoading() {
  const t = useT()
  return (
    <div className="ah-battles loading" aria-busy="true">
      <aside className="ah-spot empty"><span>{t('Finding your creators…')}</span></aside>
      <section className="ah-roster"><div className="ah-grid">{Array.from({ length: 18 }, (_, i) => <span key={i} className="ah-tile ghost" />)}</div></section>
    </div>
  )
}
