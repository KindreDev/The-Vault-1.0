import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import { playSound } from './arenaSound'
import CardZoom from './board/CardZoom'
import ConfirmDialog from './hub/ConfirmDialog'
import { lightFace } from './hub/media'
import CollectionPane from './deckbuilder/CollectionPane'
import DeckShelfView from './deckbuilder/DeckShelfView'
import DeckTray from './deckbuilder/DeckTray'
import LeaderPick from './deckbuilder/LeaderPick'
import { PERFORMER_ROLES, addCard, autoFill, removeCard } from './deckbuilder/deckMath'
import './deckbuilder/deckbuilder.css'

// A collection row dressed as a match card, for the hover zoom.
function zoomCard(card) {
  const kind = PERFORMER_ROLES.has(card.role) ? 'performer' : card.role === 'gallery' ? 'spell' : card.role
  const text = card.relic ? [card.relic.text] : card.text?.length ? card.text : (card.passive ? [card.passive] : [])
  return { ...card, kind, text, uid: `deck:${card.card_id}` }
}
const EMPTY = { id: null, name: 'New deck', leader_card_id: null, slots: [], relic_card_ids: [] }

// What a draft is, for comparing it with the saved deck.
function draftKey(d) {
  const slots = [...d.slots].sort((a, b) => a.card_id - b.card_id).map(s => `${s.card_id}x${s.count}`).join(',')
  return [d.name, d.leader_card_id ?? '', slots, [...d.relic_card_ids].sort().join(',')].join('|')
}

function toDraft(deck) {
  return deck ? { id: deck.id, name: deck.name, leader_card_id: deck.leader_card_id,
    slots: deck.slots.map(s => ({ ...s })), relic_card_ids: [...deck.relic_card_ids] } : { ...EMPTY, slots: [], relic_card_ids: [] }
}

// Deck builder (rules §4.3): the shelf of decks, the Leader pick for a new
// deck, then the editor: your cards on top, the deck as a tray at the bottom.
export default function DeckBuilder({ decks, collection, loading, onDirtyChange }) {
  const t = useT()
  const qc = useQueryClient()
  const [view, setView] = useState('shelf')            // shelf | leader | swap | edit
  const [draft, setDraft] = useState(() => toDraft(null))
  const [zoom, setZoom] = useState(null)
  const [ask, setAsk] = useState(null)
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  const leaders = useMemo(() => collection.filter(c => c.role === 'leader'), [collection])

  // Unsaved changes: asked before leaving the editor (here and in the parent).
  const saved = decks.find(d => d.id === draft.id)
  const editing = view === 'edit' || view === 'swap'
  const dirty = editing && draftKey(draft) !== draftKey(saved ? toDraft(saved) : EMPTY)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
  const guard = go => (dirty ? setAsk(() => go) : go())

  const save = useMutation({
    mutationFn: d => (d.id ? arenaApi.updateDeck(d.id, d) : arenaApi.createDeck(d)).then(r => r.data),
    onSuccess: res => {
      qc.invalidateQueries({ queryKey: ['arena-decks'] })
      setDraft(toDraft(res))
      toast.success(res.validation.valid ? t('Deck saved and ready to fight') : t('Deck saved, but it is not playable yet'))
    },
    onError: e => toast.error(e?.response?.data?.detail || t('Could not save the deck')),
  })
  const remove = useMutation({
    mutationFn: id => arenaApi.deleteDeck(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['arena-decks'] }); setDraft(toDraft(null)); setView('shelf') },
    onError: e => toast.error(e?.response?.data?.detail || t('Could not delete the deck')),
  })

  const hover = useCallback((card, rect) => setZoom(card ? { card: zoomCard(card), rect } : null), [])
  // Stable handlers (read the draft through a ref), so the memoized card tiles
  // only re-render when their own count changes.
  const draftRef = useRef(draft)
  draftRef.current = draft
  const add = useCallback(card => {
    const next = addCard(draftRef.current, card)
    if (next !== draftRef.current) { playSound('card'); draftRef.current = next; setDraft(next) }
  }, [])
  const takeOut = useCallback(card => { playSound('uncard'); setZoom(null); setDraft(d => removeCard(d, card)) }, [])
  const leaderCreators = byId[draft.leader_card_id]?.creators || []

  const pickLeader = (card, mode) => {
    if (mode === 'keep') { setDraft(d => ({ ...d, leader_card_id: card.card_id })); setView('edit'); return }
    const base = { ...toDraft(null), leader_card_id: card.card_id, name: card.face?.display_name || t('New deck') }
    setDraft(mode === 'fill' ? autoFill(base, collection, card.creators || []) : base)
    setView('edit')
  }

  // Opening a deck starts at the top of the card list.
  const editorRef = useRef(null)
  useEffect(() => {
    if (view === 'edit') editorRef.current?.scrollIntoView({ block: 'start' })
  }, [view])

  let body
  if (view === 'shelf') {
    body = <DeckShelfView decks={decks} byId={byId} onOpen={d => { setDraft(toDraft(d)); setView('edit') }} onNew={() => setView('leader')} />
  } else if (view === 'leader' || view === 'swap') {
    body = <LeaderPick leaders={leaders} current={draft.leader_card_id} swap={view === 'swap'} onPick={pickLeader}
      onBack={() => setView(view === 'swap' ? 'edit' : 'shelf')} />
  } else {
    body = (
      <div className="db-editor" ref={editorRef}>
        <CollectionPane collection={collection} draft={draft} onAdd={add} onRemove={takeOut} onHover={hover} loading={loading} />
        <DeckTray draft={draft} setName={name => setDraft(d => ({ ...d, name }))} byId={byId} saving={save.isPending}
          validation={saved?.validation} onAdd={add} onRemove={takeOut} onHover={hover}
          onAutoFill={() => { playSound('card'); setDraft(d => autoFill(d, collection, leaderCreators)) }}
          onSave={() => save.mutate(draft)} onDelete={draft.id ? () => remove.mutate(draft.id) : null}
          onBack={() => guard(() => { setDraft(toDraft(null)); setView('shelf') })} onLeader={() => setView('swap')} />
      </div>
    )
  }
  return (
    <div className="db-root">
      {body}
      <CardZoom zoom={zoom} faces={zoom ? { [String(zoom.card.card_id)]: lightFace(zoom.card.face) } : {}} />
      {ask && <ConfirmDialog title="Unsaved changes" body="Your changes to this deck are not saved." confirm="Discard changes" danger
        onConfirm={() => { ask(); setAsk(null) }} onCancel={() => setAsk(null)} />}
    </div>
  )
}
