import React, { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, FolderOpen, Library, Search, Trash2, X, Zap } from 'lucide-react'
import toast from 'react-hot-toast'
import { funscriptsApi, imagesApi } from '../../lib/api'
import { useT } from '../../i18n'
import './scriptHeatmap.css'

function formatDuration(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

const panelButton = 'flex items-center justify-center gap-1.5 w-full py-1.5 rounded-[6px] text-[16px] cursor-pointer'
const quiet = { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.6)', border: '0.5px solid rgba(255,255,255,0.1)' }

function LibraryPicker({ onPick, onClose }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const timer = setTimeout(() => setDebounced(query.trim()), 250); return () => clearTimeout(timer) }, [query])
  const { data, isFetching } = useQuery({
    queryKey: ['funscript-picker', debounced],
    queryFn: () => funscriptsApi.list({ search: debounced || undefined, limit: 30, sort: debounced ? 'name' : 'added', direction: debounced ? 'asc' : 'desc', health: 'healthy' }).then(r => r.data?.items || []),
    staleTime: 30000,
  })
  return <div className="video-script-picker">
    <div className="video-script-picker-head"><span>{t('Pick from your library')}</span><button type="button" onClick={onClose} aria-label={t('Close')}><X size={14} /></button></div>
    <label className="video-script-search"><Search size={14} /><input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search scripts…')} aria-label={t('Search scripts')} /></label>
    <div className="video-script-results">
      {(data || []).map(script => <button type="button" key={script.id} onClick={() => onPick(script)}>
        <b title={script.name}>{script.title || script.name}</b>
        <small>{[formatDuration(script.duration), script.creator, script.source_image ? t('linked to {name}', { name: script.source_image.filename }) : null].filter(Boolean).join(' · ')}</small>
      </button>)}
      {!isFetching && !(data || []).length && <div className="video-script-empty">{t('No scripts found')}</div>}
    </div>
  </div>
}

/**
 * Script controls for a video in the viewer sidebar: which script is active
 * (Main, named variants, library picks), pick one from the library, load a
 * file, unlink or delete.
 */
export default function VideoScriptPanel({ image, playerRef, invalidateKey }) {
  const t = useT()
  const qc = useQueryClient()
  const fileRef = useRef(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const { data: scripts = [] } = useQuery({
    queryKey: ['video-scripts', image.id, image.funscript_path],
    queryFn: () => imagesApi.listFunscripts(image.id).then(r => Array.isArray(r.data) ? r.data : []),
    enabled: Boolean(image.funscript_path),
    staleTime: 15000,
  })
  useEffect(() => { setPicking(false) }, [image.id])
  const refresh = () => {
    qc.invalidateQueries({ queryKey: invalidateKey })
    qc.invalidateQueries({ queryKey: ['video-scripts', image.id] })
    qc.invalidateQueries({ queryKey: ['funscripts'] })
  }
  const activate = async (body, label) => {
    setBusy(true)
    try {
      await imagesApi.setActiveFunscript(image.id, body)
      toast.success(t('Now playing {name}', { name: label }))
      setPicking(false)
      refresh()
    } catch (err) {
      toast.error(err?.response?.data?.detail || t('Could not switch script'))
    } finally { setBusy(false) }
  }
  const unlink = async (deleteFile) => {
    if (deleteFile && !window.confirm(t('Delete the active script file (and its axis files) from disk? Other variants are kept. This cannot be undone.'))) return
    try {
      await imagesApi.unlinkFunscript(image.id, deleteFile)
      toast.success(t(deleteFile ? 'Funscript unlinked and deleted' : 'Funscript unlinked'))
      refresh()
    } catch (err) {
      toast.error(err?.response?.data?.detail || t('Could not unlink funscript'))
    }
  }
  const active = scripts.find(script => script.active)
  return <div className="p-3" style={{ borderBottom: '0.5px solid rgba(255,255,255,0.07)' }}>
    <div className="text-[16px] text-[rgba(255,255,255,0.3)] uppercase tracking-widest mb-2">{t('Funscript')}</div>
    <input ref={fileRef} type="file" accept=".funscript" className="hidden"
      onChange={e => {
        const file = e.target.files?.[0]
        if (!file) return
        playerRef?.current?.promptLinkFunscript(file)
        e.target.value = ''
      }} />
    <div className="flex flex-col gap-1.5">
      {image.funscript_path
        ? <div className="text-[16px] flex items-center gap-1 min-w-0" style={{ color: 'color-mix(in srgb, var(--c-accent) 70%, transparent)' }}>
            <Zap size={16} className="flex-shrink-0" /> <span className="truncate" title={image.funscript_path}>{active ? (active.label === 'Main' ? t('Main script') : active.label) : t('Script attached')}</span>
          </div>
        : <div className="text-[16px] text-[rgba(255,255,255,0.25)]">{t('No script attached')}</div>}
      {scripts.length > 1 && <div className="video-script-list" role="radiogroup" aria-label={t('Scripts for this video')}>
        {scripts.map(script => <button type="button" key={script.funscript_id} role="radio" aria-checked={script.active} disabled={busy}
          className={script.active ? 'is-active' : ''}
          onClick={() => !script.active && activate({ funscript_id: script.funscript_id }, script.label === 'Main' ? t('Main script') : script.label)}>
          <span><b>{script.label === 'Main' ? t('Main script') : script.label}</b><small>{formatDuration(script.duration)}{script.avg_speed ? ` · ${t('avg {speed}', { speed: Math.round(script.avg_speed) })}` : ''}{script.beside ? '' : ` · ${t('library')}`}</small></span>
          {script.active && <Check size={14} />}
        </button>)}
      </div>}
      {picking
        ? <LibraryPicker onClose={() => setPicking(false)} onPick={script => activate({ funscript_id: script.id }, script.title || script.name)} />
        : <button type="button" onClick={() => setPicking(true)} className={panelButton} style={quiet}><Library size={13} /> {t('Choose from library')}</button>}
      <button type="button" onClick={() => fileRef.current?.click()} className={panelButton} style={quiet}><FolderOpen size={13} /> {t('Load .funscript')}</button>
      {image.funscript_path && <div className="flex gap-1.5">
        <button type="button" onClick={() => unlink(false)}
          className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-[6px] text-[16px] cursor-pointer"
          style={{ background: 'color-mix(in srgb, var(--c-pink) 14%, transparent)', color: 'var(--c-pink)', border: '0.5px solid color-mix(in srgb, var(--c-pink) 30%, transparent)' }}>
          <X size={12} /> {t('Unlink script')}
        </button>
        <button type="button" onClick={() => unlink(true)} title={t('Unlink & delete file')} aria-label={t('Unlink & delete file')}
          className="flex items-center justify-center px-2 py-1.5 rounded-[6px] text-[16px] cursor-pointer" style={quiet}>
          <Trash2 size={12} />
        </button>
      </div>}
    </div>
  </div>
}
