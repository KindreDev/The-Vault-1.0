import React, { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { CircleStop, GripVertical, Pause, Play, Repeat, Shuffle, SkipBack, SkipForward, SlidersHorizontal, Volume2, X } from 'lucide-react'
import { useFunscriptPlayerStore } from '../store/funscriptPlayerStore'
import { useDeviceStore } from '../store/deviceStore'
import { FunscriptCurve } from '../services/funscriptMotion'
import { useT } from '../i18n'
import ScriptHeatmap from './funscripts/ScriptHeatmap'
import '../pages/funscripts.css'
import './funscripts/playerDock.css'

const panelStyle = {
  background: 'color-mix(in srgb, var(--c-surface, #161616) 96%, black)',
  border: '1px solid color-mix(in srgb, var(--c-accent) 25%, transparent)',
  boxShadow: '0 -12px 40px rgba(0,0,0,.35)',
  color: 'var(--c-text, rgba(255,255,255,.85))',
}

function formatTime(seconds) {
  const value = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = String(value % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function IconButton({ title, onClick, active, children, disabled = false }) {
  return <button type="button" className={`fs-dock-icon ${active ? 'is-active' : ''}`} title={title} aria-label={title} aria-pressed={active || undefined} disabled={disabled} onClick={onClick}>{children}</button>
}

function hiddenTabStyle(edge, offset) {
  const common = { position: 'fixed', zIndex: 9990, width: 34, height: 34, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid color-mix(in srgb, var(--c-accent) 55%, transparent)', background: 'color-mix(in srgb, var(--c-surface, #161616) 94%, black)', color: 'var(--c-accent-text, var(--c-accent))', boxShadow: '0 4px 18px rgba(0,0,0,.35)', cursor: 'grab', touchAction: 'none' }
  if (edge === 'left') return { ...common, left: 4, top: `${offset}%`, transform: 'translateY(-50%)', borderRadius: '0 10px 10px 0' }
  if (edge === 'top') return { ...common, top: 4, left: `${offset}%`, transform: 'translateX(-50%)', borderRadius: '0 0 10px 10px' }
  if (edge === 'bottom') return { ...common, bottom: 4, left: `${offset}%`, transform: 'translateX(-50%)', borderRadius: '10px 10px 0 0' }
  return { ...common, right: 4, top: `${offset}%`, transform: 'translateY(-50%)', borderRadius: '10px 0 0 10px' }
}

/** Live stroke position (L0) from the same clock that drives the device. */
function StrokePreview({ payload, playing }) {
  const t = useT()
  const barRef = useRef(null)
  const curve = useMemo(() => {
    const actions = payload?.axes?.L0 || payload?.actions || []
    return actions.length ? new FunscriptCurve(actions) : null
  }, [payload])
  useEffect(() => {
    if (!curve || !playing) return undefined
    let frame
    const tick = () => {
      const service = useFunscriptPlayerStore.getState()._service
      const seconds = service?.getIndependentFunscriptTime?.() ?? 0
      const pos = curve.sample(seconds * 1000) ?? 0
      if (barRef.current) barRef.current.style.transform = `translateY(${100 - pos}%)`
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [curve, playing])
  return <div className="fs-dock-stroke" title={t('Stroke position')} aria-hidden="true"><i ref={barRef} /></div>
}

function Slider({ label, value, min, max, step, onChange, format }) {
  return <label className="fs-dock-slider"><span>{label}<b>{format(value)}</b></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} />
  </label>
}

function DockSettings() {
  const t = useT()
  const speed = useFunscriptPlayerStore(s => s.speed)
  const range = useFunscriptPlayerStore(s => s.range)
  const intensity = useFunscriptPlayerStore(s => s.intensity)
  const loopRegion = useFunscriptPlayerStore(s => s.loopRegion)
  const axisEnabled = useFunscriptPlayerStore(s => s.axisEnabled)
  const payload = useFunscriptPlayerStore(s => s.payload)
  const currentTime = useFunscriptPlayerStore(s => s.currentTime)
  const store = useFunscriptPlayerStore.getState()
  const axes = Object.keys(payload?.axes || {})
  const pendingA = useRef(null)
  return <div className="fs-dock-settings">
    <Slider label={t('Speed')} value={speed} min={0.25} max={3} step={0.05} onChange={store.setSpeed} format={v => `${v.toFixed(2)}×`} />
    <Slider label={t('Stroke top')} value={range.max} min={0} max={100} step={1} onChange={max => store.setRange({ max: Math.max(max, range.min + 5) })} format={v => `${v}%`} />
    <Slider label={t('Stroke bottom')} value={range.min} min={0} max={100} step={1} onChange={min => store.setRange({ min: Math.min(min, range.max - 5) })} format={v => `${v}%`} />
    <Slider label={t('Intensity')} value={intensity} min={0} max={2} step={0.05} onChange={store.setIntensity} format={v => `${Math.round(v * 100)}%`} />
    <div className="fs-dock-ab">
      <span>{t('A-B loop')}</span>
      <button type="button" onClick={() => { pendingA.current = currentTime; store.setLoopRegion(null) }}>{t('Set A')}{pendingA.current != null && !loopRegion ? ` ${formatTime(pendingA.current)}` : ''}</button>
      <button type="button" disabled={pendingA.current == null && !loopRegion} onClick={() => {
        const start = pendingA.current ?? loopRegion?.start ?? 0
        if (currentTime > start + 0.5) store.setLoopRegion({ start, end: currentTime })
        pendingA.current = null
      }}>{t('Set B')}</button>
      {loopRegion && <><b>{formatTime(loopRegion.start)}–{formatTime(loopRegion.end)}</b><button type="button" onClick={() => { pendingA.current = null; store.setLoopRegion(null) }}>{t('Clear')}</button></>}
    </div>
    {axes.length > 1 && <div className="fs-dock-axes">
      <span>{t('Axes')}</span>
      {axes.map(axis => {
        const on = axisEnabled[axis] !== false
        return <button type="button" key={axis} className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => store.setAxisEnabled(axis, !on)}>{axis}</button>
      })}
    </div>}
    {(speed !== 1 || range.min !== 0 || range.max !== 100 || intensity !== 1) && <button type="button" className="fs-dock-reset" onClick={() => { store.setSpeed(1); store.setRange({ min: 0, max: 100 }); store.setIntensity(1) }}>{t('Reset adjustments')}</button>}
  </div>
}

// The dock is portaled to <body>, beside the photo/video viewers. Inside the
// app shell its z-index only competed within the shell's own stacking context
// (z-[1]), so any viewer portaled to <body> covered it and the player seemed
// to vanish whenever a photo or video was opened. The vault-modal-root wrapper
// keeps theme-pack styles applying, as it does for modals.
export default function FunscriptPlayerDock() {
  if (typeof document === 'undefined') return <DockBody />
  return createPortal(<div className="vault-modal-root" style={{ display: 'contents' }}><DockBody /></div>, document.body)
}

function DockBody() {
  const t = useT()
  const current = useFunscriptPlayerStore(s => s.current)
  const payload = useFunscriptPlayerStore(s => s.payload)
  const queue = useFunscriptPlayerStore(s => s.queue)
  const playing = useFunscriptPlayerStore(s => s.playing)
  const preview = useFunscriptPlayerStore(s => s.preview)
  const currentTime = useFunscriptPlayerStore(s => s.currentTime)
  const duration = useFunscriptPlayerStore(s => s.duration)
  const loop = useFunscriptPlayerStore(s => s.loop)
  const loopRegion = useFunscriptPlayerStore(s => s.loopRegion)
  const shuffle = useFunscriptPlayerStore(s => s.shuffle)
  const expanded = useFunscriptPlayerStore(s => s.expanded)
  const compatibilityWarning = useFunscriptPlayerStore(s => s.compatibilityWarning)
  const dockHidden = useFunscriptPlayerStore(s => s.dockHidden)
  const dockEdge = useFunscriptPlayerStore(s => s.dockEdge)
  const dockOffset = useFunscriptPlayerStore(s => s.dockOffset)
  const store = useFunscriptPlayerStore.getState()
  const device = useDeviceStore(s => s.status) === 'connected'
  const warningMatch = compatibilityWarning?.match(/^(.+?) supports L0 only; (.+) will be skipped$/)
  const displayedWarning = warningMatch
    ? t('{provider} supports L0 only; {axes} will be skipped', { provider: warningMatch[1] === 'This device' ? t('This device') : warningMatch[1], axes: warningMatch[2] })
    : compatibilityWarning && t(compatibilityWarning)
  const dragRef = useRef(null)

  // Stay out of the way until something is playing, or a device is connected
  // with a saved queue. Without a device, playback runs as a visual preview.
  if (!current && !(queue.length && device)) return null

  const handleTabPointerDown = event => {
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = { x: event.clientX, y: event.clientY, moved: false }
    const onMove = moveEvent => {
      const state = dragRef.current
      if (!state) return
      if (Math.abs(moveEvent.clientX - state.x) + Math.abs(moveEvent.clientY - state.y) > 5) state.moved = true
      if (!state.moved) return
      const width = window.innerWidth || 1
      const height = window.innerHeight || 1
      const distances = [
        { edge: 'left', distance: moveEvent.clientX },
        { edge: 'right', distance: width - moveEvent.clientX },
        { edge: 'top', distance: moveEvent.clientY },
        { edge: 'bottom', distance: height - moveEvent.clientY },
      ].sort((a, b) => a.distance - b.distance)
      const edge = distances[0].edge
      const offset = edge === 'left' || edge === 'right' ? (moveEvent.clientY / height) * 100 : (moveEvent.clientX / width) * 100
      store.setDockPosition(edge, offset)
    }
    const onUp = () => {
      if (dragRef.current && !dragRef.current.moved) store.setDockHidden(false)
      dragRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
  }

  if (dockHidden) return <button type="button" className="fs-dock-tab" style={hiddenTabStyle(dockEdge, dockOffset)} title={t('Show independent funscript player')} aria-label={t('Show independent funscript player')} onPointerDown={handleTabPointerDown}><GripVertical size={17} /></button>

  const title = current?.title || current?.name || (queue[0]?.title) || t('Funscript')
  const status = !current ? t('{count} queued', { count: queue.length })
    : device ? `${t('Device connected')} · ${t('{count} queued', { count: queue.length })}`
    : t('Preview · connect a device to feel it')
  const togglePlay = () => {
    if (playing) { store.pause(); return }
    if (payload) store.play()
    else if (queue.length) store.loadAndPlay(queue[Math.max(0, store.currentIndex)] || queue[0], { insert: false })
  }
  return <section className="fs-dock" style={panelStyle} aria-label={t('Independent funscript player')}>
    <div className="fs-dock-row">
      <StrokePreview payload={payload} playing={playing} />
      <div className="fs-dock-title"><span title={title}><Volume2 size={15} /> {title}</span><small className={!device && current ? 'is-preview' : ''}>{status}</small></div>
      <IconButton title={t('Previous script (restarts after 3 s)')} onClick={store.previous} disabled={!queue.length}><SkipBack size={20} /></IconButton>
      <IconButton title={t(playing ? 'Pause script' : 'Play script')} onClick={togglePlay} disabled={!payload && !queue.length} active={playing}>{playing ? <Pause size={21} /> : <Play size={21} />}</IconButton>
      <IconButton title={t('Next script')} onClick={store.next} disabled={queue.length < 2}><SkipForward size={20} /></IconButton>
      <div className="fs-dock-track">
        <div className="fs-dock-heatmap-wrap">
          <ScriptHeatmap heatmap={payload?.heatmap} actions={payload?.axes?.L0 || payload?.actions} duration={duration} currentTime={currentTime} onSeek={payload ? store.seek : null} height={44} rounded={8} label={t('Script position')} />
          {loopRegion && duration > 0 && <div className="fs-dock-loop" style={{ left: `${(loopRegion.start / duration) * 100}%`, width: `${((loopRegion.end - loopRegion.start) / duration) * 100}%` }} />}
        </div>
        <div><span>{formatTime(currentTime)}</span><span>{formatTime(duration)}</span></div>
      </div>
      <IconButton title={t('Loop script')} onClick={() => store.setLoop(!loop)} active={loop}><Repeat size={19} /></IconButton>
      <IconButton title={t('Shuffle queue')} onClick={() => store.setShuffle(!shuffle)} active={shuffle}><Shuffle size={19} /></IconButton>
      <IconButton title={t('Speed, stroke range, intensity and A-B loop')} onClick={() => store.setExpanded(!expanded)} active={expanded}><SlidersHorizontal size={19} /></IconButton>
      <IconButton title={t('Stop device output (keeps connection)')} onClick={store.stopOutput} disabled={!device}><CircleStop size={20} color="var(--c-pink, #D4537E)" /></IconButton>
      <IconButton title={t('Hide player')} onClick={() => store.setDockHidden(true)}><X size={19} /></IconButton>
    </div>
    {expanded && <DockSettings />}
    {displayedWarning && <div className="fs-dock-warning">{displayedWarning}</div>}
  </section>
}
