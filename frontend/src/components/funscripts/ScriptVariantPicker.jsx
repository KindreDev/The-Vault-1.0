import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronUp, FileCode2, FolderOpen, Library } from 'lucide-react'
import ScriptLibraryPicker from './ScriptLibraryPicker'
import { useT } from '../../i18n'
import './scriptHeatmap.css'

function formatDuration(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

/**
 * Compact "which script" menu in the video player: switch between the
 * video's scripts (Main, soft, Master, repository picks), add one from the
 * script repository/library, or browse for a file. The menu portals to
 * <body> and opens upward from the trigger so it escapes the player's
 * transformed containers.
 */
export default function ScriptVariantPicker({ scripts, onPick, busy, onPickLibrary, onBrowse }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState(null)
  const [browsing, setBrowsing] = useState(false)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const active = scripts.find(script => script.active) || scripts[0]

  useLayoutEffect(() => {
    if (!open) return undefined
    const update = () => setRect(triggerRef.current?.getBoundingClientRect() || null)
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [open])
  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (triggerRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close, true)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', close, true); document.removeEventListener('keydown', onKey) }
  }, [open])

  useEffect(() => { if (!open) setBrowsing(false) }, [open])

  const canAdd = Boolean(onPickLibrary || onBrowse)
  if (!canAdd && (!active || scripts.length < 2)) return null
  const activeLabel = active ? t(active.label === 'Main' ? 'Main script' : active.label) : t('Link script')
  return <>
    <button ref={triggerRef} type="button" className={`script-variant-trigger ${open ? 'is-open' : ''}`}
      title={scripts.length ? t('Switch or add a script ({count} available)', { count: scripts.length }) : t('Link a script to this video')}
      onMouseDown={event => { event.stopPropagation(); setOpen(value => !value) }}
      onClick={event => event.stopPropagation()}>
      <FileCode2 size={14} /> <span>{activeLabel}</span> <ChevronUp size={14} />
    </button>
    {open && rect && createPortal(<div ref={menuRef} className="script-variant-menu"
      style={{ left: Math.max(8, Math.min(rect.left, window.innerWidth - 300)), bottom: window.innerHeight - rect.top + 8 }}
      onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      {scripts.length > 0 && <div className="script-variant-head">{t('Scripts for this video')}</div>}
      {scripts.map(script => <button type="button" key={script.funscript_id} disabled={busy}
        className={script.active ? 'is-selected' : ''}
        onClick={() => { setOpen(false); if (!script.active) onPick(script) }}>
        <span className="script-variant-text">
          <b>{t(script.label === 'Main' ? 'Main script' : script.label)}</b>
          <small>{[formatDuration(script.duration), script.avg_speed ? t('avg {speed}', { speed: Math.round(script.avg_speed) }) : null,
            script.axis_count > 1 ? t('{count} axes', { count: script.axis_count }) : null, script.beside ? null : t('from library')].filter(Boolean).join(' · ')}</small>
        </span>
        {script.active && <Check size={15} />}
      </button>)}
      {canAdd && <div className="script-variant-actions">
        {browsing
          ? <ScriptLibraryPicker busy={busy} onClose={() => setBrowsing(false)}
              onPick={script => { setOpen(false); onPickLibrary(script) }} />
          : <>
              {onPickLibrary && <button type="button" disabled={busy} onClick={() => setBrowsing(true)}>
                <span className="script-variant-text"><b><Library size={14} style={{ display: 'inline', marginRight: 6 }} />{t('Choose from repository / library')}</b></span>
              </button>}
              {onBrowse && <button type="button" disabled={busy} onClick={() => { setOpen(false); onBrowse() }}>
                <span className="script-variant-text"><b><FolderOpen size={14} style={{ display: 'inline', marginRight: 6 }} />{t('Browse for a .funscript file')}</b></span>
              </button>}
            </>}
      </div>}
    </div>, document.body)}
  </>
}
