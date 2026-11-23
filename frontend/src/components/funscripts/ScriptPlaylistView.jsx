import React, { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Play, Plus, Shuffle } from 'lucide-react'
import { useT } from '../../i18n'
import ScriptRow from './ScriptRow'
import { ListHead } from './ScriptList'
import { formatDuration } from './scriptModel'

/**
 * A playlist keeps its own order (drag or use the arrows); the library sort
 * never reorders it. Play all queues the playlist in that order.
 */
export default function ScriptPlaylistView({ playlist, scripts, rowProps, onReorder, onPlayAll, onNew }) {
  const t = useT()
  const [dragging, setDragging] = useState(null)
  const [over, setOver] = useState(null)
  const total = scripts.reduce((sum, script) => sum + (script.duration || 0), 0)
  const move = (from, to) => {
    if (to < 0 || to >= scripts.length || from === to) return
    const ids = scripts.map(script => script.id)
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    onReorder(ids)
  }
  return <div className="fs-playlist-view">
    <div className="fs-playlist-view-head">
      <div><h2>{playlist?.name || t('Script playlists')}</h2>
        <p>{playlist ? t('{count} scripts · {length}', { count: scripts.length, length: formatDuration(total) }) : t('Create a script playlist to organize independent sessions.')}</p></div>
      <div className="fs-playlist-head-actions">
        {scripts.length > 0 && <button type="button" className="is-primary" onClick={() => onPlayAll(false)}><Play size={16} fill="currentColor" /> {t('Play all')}</button>}
        {scripts.length > 1 && <button type="button" onClick={() => onPlayAll(true)}><Shuffle size={16} /> {t('Shuffle')}</button>}
        <button type="button" onClick={onNew}><Plus size={16} /> {t('New playlist')}</button>
      </div>
    </div>
    <ListHead sortable={false} />
    {scripts.length ? scripts.map((script, index) => <div key={script.id}
      className={`fs-playlist-entry ${dragging === index ? 'is-dragging' : ''} ${over === index ? 'is-drop-target' : ''}`}
      draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); setDragging(index) }}
      onDragOver={event => { event.preventDefault(); setOver(index) }}
      onDrop={event => { event.preventDefault(); const from = Number(event.dataTransfer.getData('text/plain')); if (Number.isInteger(from)) move(from, index); setDragging(null); setOver(null) }}
      onDragEnd={() => { setDragging(null); setOver(null) }}>
      <div className="fs-playlist-order">
        <GripVertical size={16} className="fs-grip" />
        <button type="button" title={t('Move up')} aria-label={t('Move up')} disabled={index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={14} /></button>
        <button type="button" title={t('Move down')} aria-label={t('Move down')} disabled={index === scripts.length - 1} onClick={() => move(index, index + 1)}><ArrowDown size={14} /></button>
      </div>
      <ScriptRow script={script} {...rowProps(script)} />
    </div>) : <div className="fs-loading">{t(playlist ? 'This playlist is empty. Add scripts from the collection.' : 'Create a script playlist to organize independent sessions.')}</div>}
  </div>
}
