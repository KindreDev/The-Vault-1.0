import React, { useEffect, useState } from 'react'
import { Copy, ExternalLink, Film, Heart, Link2, Play, Plus, Sparkles, Trash2, Unlink, X } from 'lucide-react'
import { LocalizedText, useT } from '../../i18n'
import ScriptHeatmap from './ScriptHeatmap'
import LinkVideoPanel from './LinkVideoPanel'
import { InlinePlaylistChooser, InlineTagEditor, RatingControl } from './ScriptControls'
import { ScriptByline, VideoThumb } from './ScriptRow'
import { formatDuration, formatMetric, relativeDate } from './scriptModel'

function Detail({ label, value, title }) {
  const t = useT()
  return <div><small title={title}>{t(label)}</small><strong>{value}</strong></div>
}

function NotesField({ script, onSave }) {
  const t = useT()
  const [draft, setDraft] = useState(script.notes || '')
  useEffect(() => { setDraft(script.notes || '') }, [script.id, script.notes])
  return <label className="fs-notes"><span>{t('Notes')}</span>
    <textarea value={draft} rows={3} placeholder={t('Your notes about this script…')}
              onChange={event => setDraft(event.target.value)}
              onBlur={() => { if (draft !== (script.notes || '')) onSave(draft) }} />
  </label>
}

function MetadataBlock({ script }) {
  const t = useT()
  const meta = script.metadata || {}
  const rows = []
  if (script.description) rows.push(['Description', script.description])
  if (meta.performers?.length) rows.push(['Performers', meta.performers.join(', ')])
  if (meta.license) rows.push(['License', meta.license])
  if (meta.notes) rows.push(['Script notes', meta.notes])
  const links = [['Script page', meta.script_url], ['Video source', meta.video_url]].filter(([, url]) => /^https?:\/\//i.test(url || ''))
  if (!rows.length && !links.length) return null
  return <div className="fs-meta-block">
    {rows.map(([label, value]) => <div key={label}><small>{t(label)}</small><p>{value}</p></div>)}
    {links.length > 0 && <div className="fs-meta-links">{links.map(([label, url]) => <a key={label} href={url} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> {t(label)}</a>)}</div>}
  </div>
}

export default function ScriptInspector({
  script, duplicates, onPlay, onPlayWithVideo, onFavorite, onRate, onSaveNotes,
  tagEditor, onAddTag, onRemoveTag, playlistChooser, onLinkVideo, onUnlinkVideo, onForget, onSelect, linkBusy,
}) {
  const t = useT()
  const [linking, setLinking] = useState(false)
  useEffect(() => { setLinking(false) }, [script?.id])
  if (!script) return <aside className="fs-inspector fs-empty-inspector"><Sparkles size={28} /><h3><LocalizedText text="Select a script" /></h3><p><LocalizedText text="Heatmap, linked video, tags, ratings and notes live here." /></p></aside>
  const missing = script.health_status === 'missing'
  const video = script.sourceVideo
  return <aside className="fs-inspector">
    <div className="fs-inspector-head">
      <div><h2>{script.title === 'Untitled script' ? t('Untitled script') : script.title}</h2><ScriptByline script={script} /></div>
      <button className={`fs-heart ${script.favorite ? 'is-favorite' : ''}`} onClick={() => onFavorite(script)} aria-label={t(script.favorite ? 'Remove favorite' : 'Favorite script')}><Heart size={22} fill={script.favorite ? 'currentColor' : 'none'} /></button>
    </div>
    <ScriptHeatmap heatmap={script.heatmap} actions={script.waveform} stats={script} duration={script.duration} height={72} className="fs-inspector-heatmap" rounded={8} />
    <div className="fs-wave-times"><span>0:00</span><span>{formatDuration(script.duration)}</span></div>
    {missing && <div className="fs-inspector-alert">
      <p>{t('This file is no longer on disk. If you moved it inside the repository or beside its video, Analyze will find it again and keep your favorite, rating, tags and playlists.')}</p>
      <button type="button" className="fs-secondary-action" onClick={() => onForget(script)}><Trash2 size={15} /> {t('Forget this entry')}</button>
    </div>}
    <div className="fs-inspector-tags">
      {script.manualTags.map(tag => <button type="button" key={tag.id ?? tag.name} className="fs-manual-tag" onClick={() => onRemoveTag(script, tag)} title={t('Remove tag')}>{tag.name}<X size={12} /></button>)}
      {script.metaTags.map(tag => <span key={`meta-${tag}`} className="fs-meta-tag" title={t('Tag from the script file')}>{tag}</span>)}
      <button type="button" className="fs-add-tag" onClick={() => onAddTag(script)}><Plus size={13} /> <LocalizedText text="Add tag" /></button>
    </div>
    {tagEditor}
    <div className="fs-rating-row"><RatingControl value={script.rating} onChange={rating => onRate(script, rating)} /></div>
    <div className="fs-inspector-actions">
      <button type="button" className="fs-primary-action" disabled={missing} onClick={() => onPlay(script)}><Play size={17} fill="currentColor" /> <LocalizedText text="Play script" /></button>
      <div className="fs-playlist-action">{playlistChooser}</div>
    </div>
    {video && <button type="button" className="fs-secondary-action fs-play-with-video" onClick={() => onPlayWithVideo(script)}><Film size={16} /> {t('Play with video')}</button>}
    <div className="fs-detail-grid">
      <Detail label="Avg speed" value={formatMetric(script.avg_speed)} title={t('EroScripts-style normalized position speed')} />
      <Detail label="Max speed" value={formatMetric(script.max_speed)} title={t('EroScripts-style normalized position speed')} />
      <Detail label="Stroke depth" value={script.stroke_depth ? `${Math.round(script.stroke_depth)}%` : '—'} />
      <Detail label="Intensity" value={script.intensity ? `${Math.round(script.intensity)} · ${t(script.intensityLabel)}` : '—'} />
      <Detail label="Active time" value={script.active_time ? `${Math.round(script.active_time)}%` : '—'} />
      <Detail label="Longest pause" value={script.longest_pause ? `${Math.round(script.longest_pause)}s` : '—'} />
      <Detail label="Coverage" value={script.coverage ? `${Math.round(script.coverage)}%` : '—'} title={t('Script length compared to the linked video')} />
      <Detail label="Axes" value={script.axes.join(' + ')} />
      <Detail label="Last played" value={t(relativeDate(script.last_played))} />
      <Detail label="Added" value={script.added ? new Date(script.added).toLocaleDateString() : '—'} />
    </div>
    <div className="fs-source-block">
      <label><LocalizedText text="Linked video" /></label>
      {video ? <div className="fs-linked-video">
        <VideoThumb script={script} size="large" />
        <div className="fs-linked-text"><b title={video.filename}>{video.filename}</b><small>{[video.creators?.join(', '), video.gallery_name].filter(Boolean).join(' · ')}</small>
          {!video.is_active && <small className="fs-link-warn">{t('This video currently plays another of its scripts')}</small>}
        </div>
      </div> : <p className="fs-muted">{t('No video linked. The script still plays on its own.')}</p>}
      <div className="fs-link-actions">
        <button type="button" className="fs-secondary-action" disabled={missing} onClick={() => setLinking(value => !value)}><Link2 size={15} /> {t(video ? 'Change video' : 'Link to a video')}</button>
        {video && <button type="button" className="fs-secondary-action" onClick={() => onUnlinkVideo(script)}><Unlink size={15} /> {t('Unlink')}</button>}
      </div>
      {linking && <LinkVideoPanel script={script} busy={linkBusy} onClose={() => setLinking(false)} onLink={imageId => { onLinkVideo(script, imageId); setLinking(false) }} />}
    </div>
    {duplicates.length > 0 && <div className="fs-source-block">
      <label><Copy size={14} /> {t('Same file elsewhere')}</label>
      {duplicates.map(other => <button type="button" key={other.id} className="fs-dup-row" onClick={() => onSelect(other)} title={other.path}>
        <b>{other.fileTitle}</b><small>{other.path}</small>
      </button>)}
    </div>}
    <MetadataBlock script={script} />
    <NotesField script={script} onSave={notes => onSaveNotes(script, notes)} />
    <div className="fs-file-path" title={script.path}>{script.path}</div>
  </aside>
}
