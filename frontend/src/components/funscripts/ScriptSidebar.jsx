import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Check, ListMusic, Pencil, Plus, Trash2, X } from 'lucide-react'
import { LocalizedText, useT } from '../../i18n'
import { formatDuration } from './scriptModel'

function QueueItem({ item, index, total, current, onPlay, onRemove, onMove, drag }) {
  const t = useT()
  return <div className={`fs-queue-item ${drag.dragging === index ? 'is-dragging' : ''} ${drag.over === index ? 'is-drop-target' : ''} ${current ? 'is-current' : ''}`} draggable
    onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); drag.setDragging(index) }}
    onDragOver={event => { event.preventDefault(); drag.setOver(index) }}
    onDrop={event => { event.preventDefault(); const from = Number(event.dataTransfer.getData('text/plain')); if (Number.isInteger(from) && from !== index) onMove(from, index); drag.reset() }}
    onDragEnd={drag.reset}>
    <span className="fs-queue-number">{index + 1}</span>
    <div className="fs-queue-reorder"><button type="button" title={t('Move up')} aria-label={t('Move up')} disabled={index === 0} onClick={() => onMove(index, index - 1)}><ArrowUp size={14} /></button><button type="button" title={t('Move down')} aria-label={t('Move down')} disabled={index === total - 1} onClick={() => onMove(index, index + 1)}><ArrowDown size={14} /></button></div>
    <button type="button" className="fs-queue-main" onClick={() => onPlay(item)}><span className="fs-queue-title" title={item.title}>{item.title}</span><span className="fs-queue-duration">{formatDuration(item.duration)}</span></button>
    <button type="button" className="fs-queue-remove" title={t('Remove from queue')} aria-label={t('Remove from queue')} onClick={() => onRemove(item.id)}><X size={15} /></button>
  </div>
}

function useDragState() {
  const [dragging, setDragging] = useState(null)
  const [over, setOver] = useState(null)
  return { dragging, over, setDragging, setOver, reset: () => { setDragging(null); setOver(null) } }
}

function PlaylistItem({ playlist, active, onSelect, onRename, onDelete, busy }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(playlist.name)
  if (editing) {
    return <form className="fs-create-playlist" onSubmit={event => { event.preventDefault(); if (name.trim()) { onRename(playlist, name.trim()); setEditing(false) } }}>
      <input autoFocus value={name} onChange={event => setName(event.target.value)} aria-label={t('Playlist name')} onKeyDown={event => { if (event.key === 'Escape') setEditing(false) }} />
      <button type="submit" aria-label={t('Save name')}><Check size={15} /></button>
    </form>
  }
  return <div className={`fs-playlist-item ${active ? 'is-active' : ''}`}>
    <button type="button" className="fs-playlist-select" onClick={() => onSelect(playlist)}><ListMusic size={17} /><span>{playlist.name}</span><b>{playlist.script_count ?? 0}</b></button>
    <button type="button" className="fs-playlist-delete" title={t('Rename {name}', { name: playlist.name })} aria-label={t('Rename {name}', { name: playlist.name })} onClick={() => { setName(playlist.name); setEditing(true) }}><Pencil size={14} /></button>
    <button type="button" className="fs-playlist-delete" title={t('Delete {name}', { name: playlist.name })} aria-label={t('Delete {name}', { name: playlist.name })} disabled={busy} onClick={event => { event.stopPropagation(); onDelete(playlist) }}><Trash2 size={15} /></button>
  </div>
}

export default function ScriptSidebar({
  playlists, selectedPlaylistId, onSelectPlaylist, onRenamePlaylist, onDeletePlaylist, deleting,
  showCreate, setShowCreate, onCreatePlaylist, queue, currentId, onPlayQueued, onRemoveQueued, onMoveQueued, onClearQueue,
}) {
  const t = useT()
  const [name, setName] = useState('')
  const drag = useDragState()
  return <aside className="fs-playlists">
    <div className="fs-column-heading"><span><LocalizedText text="Script playlists" /></span><button title={t('Create script playlist')} aria-label={t('Create script playlist')} onClick={() => setShowCreate(value => !value)}><Plus size={17} /></button></div>
    {showCreate && <form className="fs-create-playlist" onSubmit={event => { event.preventDefault(); if (name.trim()) { onCreatePlaylist(name.trim()); setName('') } }}>
      <input autoFocus value={name} onChange={event => setName(event.target.value)} placeholder={t('Playlist name')} aria-label={t('Playlist name')} />
      <button type="submit" aria-label={t('Create playlist')}><Check size={15} /></button>
    </form>}
    {playlists.length ? playlists.map(playlist => <PlaylistItem key={playlist.id} playlist={playlist} active={selectedPlaylistId === playlist.id}
      onSelect={onSelectPlaylist} onRename={onRenamePlaylist} onDelete={onDeletePlaylist} busy={deleting} />)
      : <p className="fs-muted fs-playlist-note"><LocalizedText text="Make a script playlist for your favorite sessions." /></p>}
    <div className="fs-queue-preview">
      <div className="fs-column-heading"><span><LocalizedText text="Queue" /> <b>({queue.length})</b></span>{queue.length > 0 && <button onClick={onClearQueue}><LocalizedText text="Clear" /></button>}</div>
      <div className="fs-queue-list">{queue.length
        ? queue.map((item, index) => <QueueItem key={item.id} item={item} index={index} total={queue.length} current={String(item.id) === String(currentId)}
            onPlay={onPlayQueued} onRemove={onRemoveQueued} onMove={onMoveQueued} drag={drag} />)
        : <p className="fs-muted"><LocalizedText text="Play a script or add one to the queue. Scripts play one after another." /></p>}</div>
    </div>
  </aside>
}
