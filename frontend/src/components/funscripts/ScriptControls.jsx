import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ListMusic, Search, Star, Tag, X } from 'lucide-react'
import { LocalizedText, useT } from '../../i18n'

export function DropdownSelect({ id, value, options, onChange, prefix = '', labelMap = {} }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [menuStyle, setMenuStyle] = useState(null)
  const rootRef = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (!event.target.closest(`[data-fs-dropdown="${id}"]`)) setOpen(false)
    }
    const onKeyDown = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKeyDown) }
  }, [id, open])
  useEffect(() => {
    if (!open) { setMenuStyle(null); return undefined }
    const updateMenuPosition = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const maxHeight = Math.max(160, window.innerHeight - rect.bottom - 20)
      setMenuStyle({ top: `${rect.bottom + 8}px`, left: `${rect.left}px`, minWidth: `${rect.width}px`, maxHeight: `${maxHeight}px`, overflowY: 'auto' })
    }
    updateMenuPosition()
    window.addEventListener('resize', updateMenuPosition)
    window.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateMenuPosition)
      window.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [open])
  const label = labelMap[value] || options.find(option => option === value) || options[0]
  const active = value && value !== options[0] && !prefix
  return <div ref={rootRef} className={`fs-dropdown ${open ? 'is-open' : ''} ${active ? 'is-active' : ''}`} data-fs-dropdown={id}>
    <button type="button" className="fs-dropdown-button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(current => !current)}><span>{t(prefix)}{t(label)}</span><ChevronDown size={16} /></button>
    <div className="fs-dropdown-menu" style={menuStyle || undefined} role="listbox" aria-label={t(prefix ? prefix.trim() : (options[0] || id))}>
      {options.map(option => <button type="button" role="option" aria-selected={option === value} className={option === value ? 'is-selected' : ''} key={option} onClick={() => { onChange(option); setOpen(false) }}>{t(labelMap[option] || option)}<i /></button>)}
    </div>
  </div>
}

export function InlineTagEditor({ script, draft, setDraft, onSubmit, onClose, availableTags }) {
  const t = useT()
  const current = new Set((script.tags || []).map(tag => String(tag).toLowerCase()))
  const suggestions = availableTags
    .filter(tag => !current.has(String(tag).toLowerCase()) && (!draft.trim() || String(tag).toLowerCase().includes(draft.trim().toLowerCase())))
    .slice(0, 6)
  return <form className="fs-inline-popover fs-inline-tag-editor" onSubmit={onSubmit} onClick={event => event.stopPropagation()}>
    <Tag size={16} />
    <div className="fs-inline-input-wrap">
      <input autoFocus value={draft} onChange={event => setDraft(event.target.value)} placeholder={t('Add a manual tag…')} aria-label={t('Manual script tag')} />
      {suggestions.length > 0 && <div className="fs-tag-suggestions">{suggestions.map(tag => <button type="button" key={tag} onClick={() => setDraft(tag)}>{tag}</button>)}</div>}
    </div>
    <button className="fs-inline-submit" type="submit" disabled={!draft.trim()}><LocalizedText text="Add" /></button>
    <button className="fs-inline-close" type="button" onClick={onClose} aria-label={t('Close tag editor')}><X size={16} /></button>
  </form>
}

export function InlinePlaylistChooser({ script, playlists, onAdd, onClose, onCreate }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return playlists.filter(playlist => !needle || String(playlist.name || '').toLowerCase().includes(needle))
  }, [playlists, query])
  return <div className="fs-inline-popover fs-inline-playlist-chooser">
    <div className="fs-playlist-picker-head"><ListMusic size={16} /><strong><LocalizedText text="Add to playlist" /></strong><button className="fs-inline-close" type="button" onClick={onClose} aria-label={t('Close playlist chooser')}><X size={16} /></button></div>
    <label className="fs-playlist-picker-search"><Search size={15} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search playlists…')} aria-label={t('Search playlists')} /></label>
    <div className="fs-playlist-picker-list">
      {filtered.map(playlist => <button className="fs-playlist-picker-option" type="button" key={playlist.id} onClick={() => onAdd(playlist.id, script.id)}><span><ListMusic size={15} /> {playlist.name}</span><b>{playlist.script_count ?? 0}</b></button>)}
      {!filtered.length && <span className="fs-playlist-picker-empty"><LocalizedText text="No matching playlists" /></span>}
      <button type="button" className="fs-playlist-picker-option fs-playlist-picker-new" onClick={onCreate}><span>+ {t('New playlist…')}</span></button>
    </div>
  </div>
}

export function RatingControl({ value, onChange }) {
  const t = useT()
  const rating = Math.max(0, Math.min(10, Number(value) || 0))
  return <div className="fs-rating-control" aria-label={t('Script rating')}>
    <span className="fs-rating-label">{rating ? `${rating}/10` : t('Unrated')}</span>
    <div className="fs-rating-stars">{Array.from({ length: 10 }, (_, index) => { const level = index + 1; return <button type="button" key={level} title={t('Rate {level} out of 10', { level })} aria-label={t('Rate {level} out of 10', { level })} onClick={() => onChange(rating === level ? 0 : level)}><Star size={16} fill={level <= rating ? 'currentColor' : 'none'} /></button> })}</div>
  </div>
}
