import React from 'react'
import { Activity, Copy, Film, Heart, ListPlus, Play, Tag, Trash2, Unlink } from 'lucide-react'
import { useT } from '../../i18n'
import ScriptHeatmap from './ScriptHeatmap'
import { formatDuration, formatMetric, intensityTone } from './scriptModel'

export function Badge({ children, tone = 'neutral', title }) {
  return <span className={`fs-badge fs-badge-${tone}`} title={title}>{children}</span>
}

export function ScriptByline({ script }) {
  const t = useT()
  const parts = []
  if (script.author) parts.push(`${t('by')} ${script.author}`)
  if (script.videoCreators.length) parts.push(script.videoCreators.slice(0, 2).join(', '))
  else if (script.galleryName) parts.push(script.galleryName)
  if (!parts.length) parts.push(script.in_repository ? t('Script repository') : t('Local library'))
  return <div className="fs-script-byline" title={parts.join(' · ')}>
    {parts.map((part, index) => <React.Fragment key={index}>{index > 0 && <span>·</span>}{part}</React.Fragment>)}
  </div>
}

export function VideoThumb({ script, size = 'row' }) {
  const thumb = script.sourceVideo?.thumb_url
  return <div className={`fs-video-thumb fs-video-thumb-${size} ${thumb ? '' : 'is-empty'}`}>
    {thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} /> : script.image_id ? <Film size={18} /> : <Unlink size={18} />}
  </div>
}

export default function ScriptRow({ script, selected, onSelect, onPlay, onQueue, onFavorite, onAddTag, onRemove, children }) {
  const t = useT()
  const missing = script.health_status === 'missing'
  return <div className={`fs-script-row ${selected ? 'is-selected' : ''} ${missing ? 'is-missing' : ''}`} onClick={() => onSelect(script)}>
    <div className="fs-row-play">
      <button className="fs-play-button" title={t('Play script independently')} aria-label={t('Play script independently')} disabled={missing} onClick={e => { e.stopPropagation(); onPlay(script) }}>
        <Play size={17} fill="currentColor" />
      </button>
      <button className="fs-queue-add" title={t('Add to queue')} aria-label={t('Add to queue')} disabled={missing} onClick={e => { e.stopPropagation(); onQueue(script) }}>
        <ListPlus size={16} />
      </button>
      <button className={`fs-heart ${script.favorite ? 'is-favorite' : ''}`} title={t(script.favorite ? 'Remove favorite' : 'Favorite script')} aria-label={t(script.favorite ? 'Remove favorite' : 'Favorite script')} onClick={e => { e.stopPropagation(); onFavorite(script) }}>
        <Heart size={17} fill={script.favorite ? 'currentColor' : 'none'} />
      </button>
    </div>
    <div className="fs-script-summary">
      <div className="fs-script-identity">
        <VideoThumb script={script} />
        <div className="fs-script-text">
          <div className="fs-script-title" title={script.fileTitle}>{script.title === 'Untitled script' ? t('Untitled script') : script.title}</div>
          <ScriptByline script={script} />
        </div>
      </div>
    </div>
    <div className="fs-metric"><span>{formatDuration(script.duration)}</span><small>{t('Duration')}</small></div>
    <div className="fs-metric"><span>{script.actions ? script.actions.toLocaleString() : '—'}</span><small>{t('Actions')}</small></div>
    <div className="fs-metric"><span>{formatMetric(script.max_speed)}</span><small title={t('EroScripts-style normalized position speed')}>{t('Max Speed')}</small></div>
    <div className="fs-metric"><span>{formatMetric(script.avg_speed)}</span><small title={t('EroScripts-style normalized position speed')}>{t('Avg Speed')}</small></div>
    <div className="fs-row-labels">
      {missing ? <Badge tone="danger">{t('Missing file')}</Badge> : <>
        <Badge tone={intensityTone(script.intensityLabel)}>{t(script.intensityLabel)}</Badge>
        {script.range !== 'Unclassified' && <Badge tone="focus">{t(script.range)}</Badge>}
        {script.focus !== 'Balanced' && script.focus !== 'Unclassified' && <Badge tone="focus">{t(script.focus)}</Badge>}
        {script.multi_axis && <Badge tone="device" title={script.axes.join(' + ')}><Activity size={12} /> {script.axes.length} {t('axes')}</Badge>}
        {script.duplicateCount > 1 && <Badge tone="amber" title={t('The same file exists {count} times', { count: script.duplicateCount })}><Copy size={12} /> ×{script.duplicateCount}</Badge>}
        {!script.image_id && <Badge tone="neutral">{t('No video')}</Badge>}
        {[...script.tags, ...script.metaTags].slice(0, 2).map(tag => <Badge key={tag} tone="tag">{tag}</Badge>)}
      </>}
    </div>
    <button className="fs-more" onClick={e => { e.stopPropagation(); onRemove ? onRemove(script) : onAddTag(script) }} title={t(onRemove ? 'Remove from playlist' : 'Add manual tag')} aria-label={t(onRemove ? 'Remove from playlist' : 'Add manual tag')}>{onRemove ? <Trash2 size={17} /> : <Tag size={17} />}</button>
    <ScriptHeatmap heatmap={script.heatmap} actions={script.waveform} duration={script.duration} height={32} className="fs-row-heatmap" rounded={5} />
    {children}
  </div>
}
