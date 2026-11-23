import React, { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Film, Link2, LoaderCircle, Search, X } from 'lucide-react'
import { funscriptsApi } from '../../lib/api'
import { useT } from '../../i18n'
import { formatDuration } from './scriptModel'

/**
 * Pick the video a library script belongs to. Without a query it suggests
 * videos whose names resemble the script's filename, metadata title or source
 * URL; typing searches video filenames and gallery names.
 */
export default function LinkVideoPanel({ script, onLink, onClose, busy }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250)
    return () => clearTimeout(timer)
  }, [query])
  const { data, isFetching } = useQuery({
    queryKey: ['funscript-suggestions', script.id, debounced],
    queryFn: () => funscriptsApi.suggestions(script.id, debounced || undefined).then(r => r.data),
    staleTime: 60000,
  })
  const rows = Array.isArray(data) ? data : []
  return <div className="fs-link-panel">
    <div className="fs-link-head">
      <strong><Link2 size={16} /> {t('Link to a video')}</strong>
      <button type="button" className="fs-inline-close" onClick={onClose} aria-label={t('Close')}><X size={16} /></button>
    </div>
    <label className="fs-link-search"><Search size={15} />
      <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search videos or galleries…')} aria-label={t('Search videos or galleries')} />
      {isFetching && <LoaderCircle size={15} className="fs-spin" />}
    </label>
    <div className="fs-link-hint">{debounced ? t('Search results') : t('Suggested by name')}</div>
    <div className="fs-link-list">
      {rows.length ? rows.map(row => <button type="button" key={row.id} className="fs-link-option" disabled={busy} onClick={() => onLink(row.id)}>
        <span className="fs-link-thumb">{row.thumb_url ? <img src={row.thumb_url} alt="" loading="lazy" /> : <Film size={16} />}</span>
        <span className="fs-link-text">
          <b title={row.filename}>{row.filename}</b>
          <small>{[row.creators?.slice(0, 2).join(', '), row.gallery_name].filter(Boolean).join(' · ')}{row.duration ? ` · ${formatDuration(row.duration)}` : ''}</small>
          {row.has_script && <small className="fs-link-warn">{t('Has a script already — this one becomes its active script')}</small>}
        </span>
      </button>) : <div className="fs-link-empty">{isFetching ? t('Searching…') : debounced ? t('No videos match') : t('No similar video names. Try a search.')}</div>}
    </div>
  </div>
}
