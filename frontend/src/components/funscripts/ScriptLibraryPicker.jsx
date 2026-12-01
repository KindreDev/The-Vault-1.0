import React, { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { funscriptsApi } from '../../lib/api'
import { useT } from '../../i18n'
import './scriptHeatmap.css'

function formatDuration(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

/**
 * Search the script library and pick one script. "Repository" lists only the
 * scripts in the Settings script repository folder; "All scripts" also lists
 * scripts stored next to other videos. Used by the viewer sidebar and the
 * video player's script menu.
 */
export default function ScriptLibraryPicker({ onPick, onClose, busy = false }) {
  const t = useT()
  const [scope, setScope] = useState('repository')
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const timer = setTimeout(() => setDebounced(query.trim()), 250); return () => clearTimeout(timer) }, [query])
  const { data, isFetching } = useQuery({
    queryKey: ['funscript-picker', scope, debounced],
    queryFn: () => funscriptsApi.list({
      search: debounced || undefined, limit: 60, health: 'healthy',
      scope: scope === 'repository' ? 'repository' : undefined,
      sort: debounced || scope === 'repository' ? 'name' : 'added',
      direction: debounced || scope === 'repository' ? 'asc' : 'desc',
    }).then(r => r.data?.items || []),
    staleTime: 30000,
  })
  return <div className="video-script-picker" onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <div className="video-script-picker-head"><span>{t('Pick a script')}</span><button type="button" onClick={onClose} aria-label={t('Close')}><X size={14} /></button></div>
    <div className="video-script-scope" role="tablist" aria-label={t('Where to look')}>
      {[['repository', t('Repository')], ['all', t('All scripts')]].map(([value, label]) =>
        <button type="button" key={value} role="tab" aria-selected={scope === value}
          className={scope === value ? 'is-active' : ''} onClick={() => setScope(value)}>{label}</button>)}
    </div>
    <label className="video-script-search"><Search size={14} /><input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search scripts…')} aria-label={t('Search scripts')} /></label>
    <div className="video-script-results">
      {(data || []).map(script => <button type="button" key={script.id} disabled={busy} onClick={() => onPick(script)}>
        <b title={script.path}>{script.title || script.name}</b>
        <small>{[formatDuration(script.duration), script.creator, script.source_image ? t('linked to {name}', { name: script.source_image.filename }) : null].filter(Boolean).join(' · ')}</small>
      </button>)}
      {!isFetching && !(data || []).length && <div className="video-script-empty">
        {scope === 'repository' && !debounced ? t('No scripts in your script repository (set its folder in Settings)') : t('No scripts found')}
      </div>}
    </div>
  </div>
}
