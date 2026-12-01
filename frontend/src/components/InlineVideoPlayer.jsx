import React, { useState, useRef, useCallback, useEffect, useLayoutEffect, useImperativeHandle, forwardRef } from 'react'
import { LocalizedText, useT } from '../i18n'
import { Play, Pause, Volume2, VolumeX, Repeat, Repeat1, Shuffle, Zap, Link2, Loader2, Minus, Plus, RotateCcw } from 'lucide-react'
import toast from 'react-hot-toast'
import { deviceService } from '../services/device'
import { useDeviceStore } from '../store/deviceStore'
import { funscriptsApi, imagesApi } from '../lib/api'
import { getSavedVideoVolume, saveVideoVolume } from '../lib/videoVolume'
import { getSavedVideoLoop, saveVideoLoop, useVideoLoop } from '../lib/videoLoop'
import { hasNativeVideoBridge, isNativeVideoSource } from '../lib/nativeVideo'
import VaultVideo from './VaultVideo'
import ScriptHeatmap from './funscripts/ScriptHeatmap'
import ScriptVariantPicker from './funscripts/ScriptVariantPicker'
import { computeHeatmap } from '../lib/scriptHeatmap'
import { suspendVideoPreviews } from '../lib/videoPreview'

function fmtTime(s) {
  if (!s || !isFinite(s)) return '0:00'
  const h   = Math.floor(s / 3600)
  const m   = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`
  return `${m}:${String(sec).padStart(2,'0')}`
}

// Human-readable labels for T-Code axis IDs (used by the multi-axis badge row)
const AXIS_LABELS = {
  L0: 'Stroke', L1: 'Surge', L2: 'Sway',
  R0: 'Twist',  R1: 'Roll',  R2: 'Pitch',
}

// Axis IDs present in a loaded funscript. Single-axis → ['L0']; multi-axis adds
// rotation/extra axes. Derived from the funscript itself (not global state) so a
// player only ever reflects its OWN script — safe when several are mounted.
function axisIdsOf(data) {
  if (!data) return []
  const axes = data.axes && typeof data.axes === 'object' ? data.axes : null
  if (axes) {
    const ids = Object.keys(axes).filter(id => Array.isArray(axes[id]) && axes[id].length)
    if (ids.length) return ids
  }
  return data.actions?.length ? ['L0'] : []
}

// Compact funscript readout next to the controls. Uses the server's numbers
// (EroScripts peak count, average and max speed) so the player agrees with
// the Funscripts library; an unsaved dropped script only shows its length.
function FunscriptStatsPill({ funscript, duration }) {
  const t = useT()
  if (!funscript?.actions?.length) return null
  const stats = funscript.stats
  const lastAt = funscript.actions[funscript.actions.length - 1]?.at ?? 0
  const coveragePct = duration ? Math.min(100, Math.round(((lastAt / 1000) / duration) * 100)) : null
  const parts = stats
    ? [
        t('{count} actions', { count: Math.round(stats.action_count || 0).toLocaleString() }),
        stats.avg_speed ? t('avg {speed}', { speed: Math.round(stats.avg_speed) }) : null,
        stats.max_speed ? t('max {speed}', { speed: Math.round(stats.max_speed) }) : null,
      ]
    : [t('{count} points', { count: funscript.actions.length.toLocaleString() })]
  if (coveragePct !== null && coveragePct < 98) parts.push(t('covers {percent}%', { percent: coveragePct }))
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full flex-shrink-0 flex-wrap"
          title={t('EroScripts-style numbers: peak-to-peak actions, average and max position speed')}
          style={{
            fontSize: 16, fontWeight: 600, color: 'color-mix(in srgb, var(--accent) 85%, white)',
            background: 'color-mix(in srgb, var(--accent) 16%, transparent)',
            border: '0.5px solid color-mix(in srgb, var(--accent) 35%, transparent)',
          }}>
      <Zap size={10} fill="currentColor" />{parts.filter(Boolean).join(' · ')}
    </span>
  )
}

// Sync-offset nudge: shift funscript timing relative to the video (±10 s,
// 50 ms steps). Saved per video in the database; in-memory only when there
// is no imageId (e.g. an unsaved "play once" override script).
function FunscriptOffsetControl({ offsetMs, onChange }) {
  const t = useT()
  const step = 50
  const clamp = (v) => Math.max(-10000, Math.min(10000, v))
  return (
    <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full flex-shrink-0"
         style={{
           fontSize: 16, fontWeight: 600, color: 'color-mix(in srgb, var(--accent) 85%, white)',
           background: 'color-mix(in srgb, var(--accent) 12%, transparent)',
           border: '0.5px solid color-mix(in srgb, var(--accent) 30%, transparent)',
         }}>
      <span style={{ opacity: 0.75, paddingLeft: 4 }}><LocalizedText text={"Sync"} /></span>
      <button onMouseDown={e => { e.stopPropagation(); onChange(clamp(offsetMs - step)) }}
              title={t("Device moves later")}
              className="cursor-pointer flex items-center justify-center rounded-full"
              style={{ width: 16, height: 16, background: 'rgba(255,255,255,0.08)' }}>
        <Minus size={9} />
      </button>
      <span className="font-mono tabular-nums" style={{ minWidth: 42, textAlign: 'center' }}>
        {offsetMs > 0 ? '+' : ''}{offsetMs}<LocalizedText text={"ms"} after=" " /></span>
      <button onMouseDown={e => { e.stopPropagation(); onChange(clamp(offsetMs + step)) }}
              title={t("Device moves earlier (use if it lags the video)")}
              className="cursor-pointer flex items-center justify-center rounded-full"
              style={{ width: 16, height: 16, background: 'rgba(255,255,255,0.08)' }}>
        <Plus size={9} />
      </button>
      {offsetMs !== 0 && (
        <button onMouseDown={e => { e.stopPropagation(); onChange(0) }}
                title={t("Reset offset to 0")}
                className="cursor-pointer flex items-center justify-center rounded-full ml-0.5"
                style={{ width: 16, height: 16, background: 'rgba(255,255,255,0.08)' }}>
          <RotateCcw size={9} />
        </button>
      )}
    </div>
  )
}

const InlineVideoPlayer = forwardRef(function InlineVideoPlayer({
  src,
  preloadKey,
  nextSrc,
  imageId           = null,
  funscriptPath     = null,
  overrideFunscript = null,
  onViewTracked,
  onEnded,
  onFunscriptChange,
  videoZoom    = 1,
  videoPan     = { x: 0, y: 0 },
  isFullscreen = false,
  showControls = true,
  // Shuffle playback. The owning list passes its CURRENT filtered selection, so
  // shuffling inside a tag/funscript filter can only ever pick from that
  // filtered set — never from the library at large.
  shuffle       = false,
  onToggleShuffle = null,
  // Whether this player is allowed to drive the connected device. Defaults to
  // true so single-video contexts (gallery/image viewers) behave as before; the
  // playlist viewer sets it false on every panel except the one the user
  // has synced, since the device can only follow one video at a time.
  deviceSync   = true,
}, ref) {
  const videoRef    = useRef(null)
  const viewTracked = useRef(false)
  const seekBarRef  = useRef(null)
  const lastTimeRef = useRef(0)
  const preparingTimerRef = useRef(null)
  const t = useT()

  const [playing,      setPlaying]      = useState(false)
  const [time,         setTime]         = useState(0)
  const [duration,     setDuration]     = useState(0)
  const [volume,       setVolume]       = useState(getSavedVideoVolume)
  const [muted,        setMuted]        = useState(false)
  const loopVideo = useVideoLoop()
  // Playback rate is keyboard-only for now; kept in state so a re-render (a
  // seek, a script load) can't quietly reset the element back to 1×.
  const [rate,         setRate]         = useState(1)
  const [funscript,    setFunscript]    = useState(null)
  const [scriptSynced, setScriptSynced] = useState(false)
  const [videoError,   setVideoError]   = useState(null)
  const [preparingVideo, setPreparingVideo] = useState(true)
  useLayoutEffect(() => suspendVideoPreviews(), [])
  const [transcodeFallback, setTranscodeFallback] = useState(false)
  const [scriptDrag,   setScriptDrag]   = useState(false)  // .funscript being dragged over
  const [droppedScript, setDroppedScript] = useState(null) // { name, content, parsed } awaiting confirm
  const [linking,      setLinking]      = useState(false)
  const [funscriptOffsetMs, setFunscriptOffsetMs] = useState(0)
  const [scriptRevision, setScriptRevision] = useState(0)
  const [scriptOptions, setScriptOptions] = useState([])
  const [switchingScript, setSwitchingScript] = useState(false)
  const offsetSaveTimer = useRef(null)
  const scriptFileRef = useRef(null)
  // Read a picked/dropped file and show the link-confirmation dialog. Shared
  // by drag-and-drop, the sidebar's browse button and the player's menu.
  const promptLinkFile = async (file) => {
    if (!imageId || !file) return
    try {
      const content = await file.text()
      const parsed = JSON.parse(content)
      if (!Array.isArray(parsed.actions) || parsed.actions.length === 0) throw new Error('no actions')
      setDroppedScript({ name: file.name, content, parsed })
    } catch {
      toast.error(t('Not a valid funscript'))
    }
  }
  const dragDepth = useRef(0)

  const deviceStatus    = useDeviceStore(s => s.status)
  const deviceConnected = deviceStatus === 'connected'

  const funscriptAxes  = useDeviceStore(s => s.funscriptAxes)
  const setDetectedAxes = useDeviceStore(s => s.setDetectedAxes)
  const setAxisEnabled  = useDeviceStore(s => s.setAxisEnabled)

  // Axes present in THIS player's script — drives the local badge row.
  const localAxes = axisIdsOf(funscript)

  useImperativeHandle(ref, () => ({
    togglePlay: () => {
      if (!videoRef.current) return
      videoRef.current.paused ? videoRef.current.play() : videoRef.current.pause()
    },
    seek: (delta) => {
      const v = videoRef.current
      if (!v) return
      const dur = v.duration
      if (!dur || isNaN(dur)) return
      v.currentTime = Math.max(0, Math.min(dur - 0.05, v.currentTime + delta))
      deviceService.onVideoSeek()
    },

    // ── Keyboard surface ──────────────────────────────────────────────────
    // Everything below exists so the hotkeys work identically in every viewer
    // that mounts this player. Each returns the value it settled on, so the
    // caller can put the real number in its toast rather than guessing.
    restart: () => {
      const v = videoRef.current
      if (!v) return
      v.currentTime = 0
      deviceService.onVideoSeek()
      if (v.paused) deviceService.primedPlay(v)
    },
    toggleMute: () => {
      const v = videoRef.current
      if (!v) return false
      v.muted = !v.muted
      setMuted(v.muted)
      return v.muted
    },
    adjustVolume: (delta) => {
      const v = videoRef.current
      if (!v) return 0
      const next = Math.max(0, Math.min(1, Math.round((v.volume + delta) * 20) / 20))
      v.volume = next
      setVolume(next)
      saveVideoVolume(next)
      // Nudging the volume up off zero should actually make noise, not leave
      // you fiddling with a slider that is already at 40% behind a mute.
      if (next > 0 && v.muted) { v.muted = false; setMuted(false) }
      return next
    },
    toggleLoop: () => {
      return saveVideoLoop(!getSavedVideoLoop())
    },
    adjustRate: (delta) => {
      const v = videoRef.current
      if (!v) return 1
      const next = Math.max(0.25, Math.min(4, Math.round((v.playbackRate + delta) * 100) / 100))
      v.playbackRate = next
      setRate(next)
      return next
    },
    setRate: (value) => {
      const v = videoRef.current
      if (!v) return 1
      const next = Math.max(0.25, Math.min(4, value))
      v.playbackRate = next
      setRate(next)
      return next
    },
    hasScript: () => !!funscript,
    // null means "nothing to sync" so the caller can say so instead of
    // silently doing nothing.
    toggleScriptSync: () => {
      if (!funscript) return null
      toggleScriptSync()
      return !scriptSynced
    },
    // Load a File (or File-like) and surface the same link-confirmation
    // dialog used by drag-and-drop, so the sidebar "Load .funscript" button
    // shares one flow with the video-drop path.
    promptLinkFunscript: (file) => promptLinkFile(file),
  }))

  // ── Critical: release video resources on unmount ─────────────────────────
  // Without this, navigating away leaves the video element buffering in the
  // background, holding a file handle open on the HDD. On slow drives with
  // multiple open videos this causes the app to lock up.
  useEffect(() => {
    return () => {
      const v = videoRef.current
      if (!v) return
      v.pause()
      v.removeAttribute('src')
      v.load() // forces the browser to tear down its media pipeline
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const apply = (data) => {
      if (cancelled) return
      const loaded = data?.actions ? { ...data, heatmap: data.heatmap || computeHeatmap(data.actions) } : null
      setFunscript(loaded)
      setDetectedAxes(axisIdsOf(data))
      if (loaded && imageId && !overrideFunscript) {
        let offset = Number(loaded.offset_ms) || 0
        // One-time move of an offset saved by older versions in this browser.
        try {
          const legacy = localStorage.getItem(`vault_fs_offset_${imageId}`)
          if (legacy !== null) {
            if (!offset && parseInt(legacy, 10)) {
              offset = parseInt(legacy, 10)
              imagesApi.setFunscriptOffset(imageId, offset).catch(() => {})
            }
            localStorage.removeItem(`vault_fs_offset_${imageId}`)
          }
        } catch {}
        setFunscriptOffsetMs(offset)
        deviceService.setFunscriptOffset(offset)
      }
    }
    if (overrideFunscript?.actions) { apply(overrideFunscript); return () => { cancelled = true } }
    if (!imageId || !funscriptPath) { apply(null); return () => { cancelled = true } }
    imagesApi.getFunscript(imageId)
      .then(r => apply(r.data))
      .catch(() => apply(null))
    return () => { cancelled = true; setDetectedAxes([]) }
  }, [imageId, funscriptPath, overrideFunscript, scriptRevision])

  // Every script this video can play (Main, variants, library picks).
  useEffect(() => {
    let cancelled = false
    // Fetched even without an active script: scripts attached earlier stay
    // choosable after the active one is unlinked.
    if (!imageId) { setScriptOptions([]); return undefined }
    imagesApi.listFunscripts(imageId)
      .then(r => { if (!cancelled) setScriptOptions(Array.isArray(r.data) ? r.data : []) })
      .catch(() => { if (!cancelled) setScriptOptions([]) })
    return () => { cancelled = true }
  }, [imageId, funscriptPath, scriptRevision])

  const pickScript = useCallback(async (script) => {
    if (!imageId) return
    setSwitchingScript(true)
    try {
      await imagesApi.setActiveFunscript(imageId, { funscript_id: script.funscript_id ?? script.id })
      setScriptRevision(value => value + 1)
      onFunscriptChange?.()
      const label = script.label ? (script.label === 'Main' ? t('Main script') : script.label) : (script.title || script.name)
      toast.success(t('Now playing {name}', { name: label }))
    } catch (err) {
      toast.error(err?.response?.data?.detail || t('Could not switch script'))
    } finally {
      setSwitchingScript(false)
    }
  }, [imageId, onFunscriptChange, t])

  // A synced play counts toward the script's play count (Dashboard → Top
  // funscripts), once per video and script, and only while a device is
  // connected and following it — the same rule as the Funscripts page player.
  const countedScriptPlay = useRef(null)
  const countScriptPlay = useCallback(() => {
    const id = funscript?.funscript_id
    const v = videoRef.current
    if (!id || !v || v.paused) return
    if (useDeviceStore.getState().status !== 'connected' || !deviceService.isFunscriptActive()) return
    const key = `${imageId}:${id}`
    if (countedScriptPlay.current === key) return
    countedScriptPlay.current = key
    funscriptsApi.markPlayed(id).catch(() => {})
  }, [funscript, imageId])
  const countScriptPlayRef = useRef(countScriptPlay)
  countScriptPlayRef.current = countScriptPlay

  useEffect(() => {
    if (!funscript || !videoRef.current || !deviceSync) return
    deviceService.loadFunscript(funscript, videoRef.current)
    // loadFunscript may have taken control itself (auto-sync) — mirror that so
    // the button shows "Synced" rather than inviting a redundant click.
    if (deviceService.isFunscriptActive()) {
      setScriptSynced(true)
      countScriptPlayRef.current()
    }
    return () => {
      deviceService.releaseFunscriptControl()
      deviceService.unloadFunscript()
      setScriptSynced(false)
    }
  }, [funscript, deviceSync])

  // Sync offset: loaded with the script (saved per video in the database).
  // A new video starts from 0 until its script arrives; an unsaved override
  // script keeps its offset in memory only.
  useEffect(() => {
    setFunscriptOffsetMs(0)
    deviceService.setFunscriptOffset(0)
    // Only the video changes the stored offset. Re-running on every render
    // re-sent it ~4×/s and restarted the Handy stream.
  }, [imageId])

  const handleOffsetChange = useCallback((ms) => {
    setFunscriptOffsetMs(ms)
    deviceService.setFunscriptOffset(ms)
    if (imageId && !overrideFunscript) {
      clearTimeout(offsetSaveTimer.current)
      offsetSaveTimer.current = setTimeout(() => {
        imagesApi.setFunscriptOffset(imageId, ms).catch(() => toast.error(t('Could not save the sync offset')))
      }, 500)
    }
  }, [imageId, overrideFunscript, t])
  useEffect(() => () => clearTimeout(offsetSaveTimer.current), [])

  const toggleScriptSync = useCallback(() => {
    if (!scriptSynced) {
      deviceService.takeFunscriptControl()
      setScriptSynced(true)
      countScriptPlay()
    } else {
      deviceService.releaseFunscriptControl()
      setScriptSynced(false)
    }
  }, [scriptSynced, countScriptPlay])

  const togglePlay = useCallback(() => {
    if (!videoRef.current) return
    // primedPlay falls straight through to play() unless the preload option is
    // on and a Handy is actually following a script.
    videoRef.current.paused ? deviceService.primedPlay(videoRef.current) : videoRef.current.pause()
  }, [])

  const handlePlay = useCallback(() => {
    setPlaying(true)
    deviceService.onVideoPlay()
    countScriptPlay()
    if (!viewTracked.current && onViewTracked) {
      viewTracked.current = true
      onViewTracked()
    }
  }, [onViewTracked, countScriptPlay])

  const handlePause = useCallback(() => {
    setPlaying(false)
    deviceService.onVideoPause()
  }, [])

  const seekTo = useCallback((seconds) => {
    const v = videoRef.current
    if (!v) return
    const dur = v.duration
    if (!dur || isNaN(dur)) return
    v.currentTime = Math.max(0, Math.min(dur - 0.05, seconds))
    deviceService.onVideoSeek()
  }, [])

  const seek = useCallback((delta) => {
    const v = videoRef.current
    if (!v) return
    const dur = v.duration
    if (!dur || isNaN(dur)) return
    v.currentTime = Math.max(0, Math.min(dur - 0.05, v.currentTime + delta))
    deviceService.onVideoSeek()
  }, [])

  useEffect(() => {
    const bar = seekBarRef.current
    if (!bar) return

    const applySeek = (clientX) => {
      const v = videoRef.current
      if (!v) return
      const dur = v.duration
      if (!dur || isNaN(dur)) return
      const rect = bar.getBoundingClientRect()
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      v.currentTime = Math.min(dur - 0.05, frac * dur)
      deviceService.onVideoSeek()
    }

    const handleDown = (e) => {
      e.stopPropagation()
      e.preventDefault()
      applySeek(e.clientX)
      const onMove = (ev) => applySeek(ev.clientX)
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp, { capture: true })
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp, { capture: true })
    }

    bar.addEventListener('mousedown', handleDown)
    return () => bar.removeEventListener('mousedown', handleDown)
  }, [])

  const handleVolumeChange = useCallback((e) => {
    const v = parseFloat(e.target.value)
    setVolume(v)
    if (videoRef.current) videoRef.current.volume = v
    saveVideoVolume(v)
    if (v > 0) setMuted(false)
  }, [])

  const toggleMute = useCallback(() => {
    if (!videoRef.current) return
    videoRef.current.muted = !videoRef.current.muted
    setMuted(videoRef.current.muted)
  }, [])

  const pct = duration ? (time / duration) * 100 : 0

  const playbackSrc = transcodeFallback && imageId
    ? `/api/images/${imageId}/file?transcode=1`
    : src

  // Human-readable error from the browser's MediaError code
  const handleVideoError = useCallback(() => {
    clearTimeout(preparingTimerRef.current)
    setPreparingVideo(false)
    const v = videoRef.current
    const code = v?.error?.code
    if (v?.engine === 'libVLC') {
      setVideoError(v.error?.message || 'VLC could not play this video. Retry to try again.')
      return
    }
    // MP4/WebM can still contain a browser-incompatible codec such as HEVC.
    // Give the server one chance to convert it before showing an error.  WMV,
    // MKV, AVI, MOV and M4V are converted automatically by the file endpoint.
    if (imageId && !transcodeFallback) {
      setVideoError(null)
      setPreparingVideo(true)
      setTranscodeFallback(true)
      return
    }
    // In the desktop shell VaultVideo is already waiting briefly before it
    // falls back to VLC. Keep the compatible-stream loading state visible
    // instead of flashing a terminal browser error during that handoff.
    if (hasNativeVideoBridge() && isNativeVideoSource(playbackSrc)) {
      setVideoError(null)
      setPreparingVideo(true)
      return
    }
    const msgs = {
      1: 'Playback aborted.',
      2: 'Network error while loading video.',
      3: 'The Vault could not play this video after trying a compatible playback copy.\nRetry to try again.',
      4: 'The Vault could not load this video or create a compatible playback copy.\nRetry to try again.',
    }
    setVideoError(msgs[code] ?? 'Unknown video error.')
  }, [imageId, playbackSrc, transcodeFallback])

  useLayoutEffect(() => {
    clearTimeout(preparingTimerRef.current)
    setPreparingVideo(true)
    setTranscodeFallback(false)
    setVideoError(null)
    return () => clearTimeout(preparingTimerRef.current)
  }, [src, imageId])

  // ── Funscript drag-and-drop: drop a .funscript onto the video to link it ──
  const isFileDrag = (e) => e.dataTransfer?.types?.includes('Files')

  const onScriptDragEnter = useCallback((e) => {
    if (!imageId || !isFileDrag(e)) return
    e.preventDefault()
    dragDepth.current += 1
    setScriptDrag(true)
  }, [imageId])

  const onScriptDragLeave = useCallback((e) => {
    if (!isFileDrag(e)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setScriptDrag(false)
  }, [])

  const onScriptDrop = useCallback(async (e) => {
    if (!imageId || !isFileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = 0
    setScriptDrag(false)
    const file = [...(e.dataTransfer.files || [])].find(f => f.name.toLowerCase().endsWith('.funscript'))
    if (!file) { toast.error(t('Drop a .funscript file')); return }
    try {
      const content = await file.text()
      const parsed = JSON.parse(content)
      if (!Array.isArray(parsed.actions) || parsed.actions.length === 0) throw new Error('no actions')
      setDroppedScript({ name: file.name, content, parsed })
    } catch {
      toast.error(t('Not a valid funscript'))
    }
  }, [imageId, t])

  const applyScriptLocally = useCallback((parsed) => {
    setFunscript(parsed)
    setDetectedAxes(axisIdsOf(parsed))
  }, [setDetectedAxes])

  const linkDroppedScript = useCallback(async () => {
    if (!droppedScript || !imageId) return
    setLinking(true)
    try {
      await imagesApi.linkFunscript(imageId, droppedScript.content)
      applyScriptLocally({ ...droppedScript.parsed, heatmap: computeHeatmap(droppedScript.parsed.actions) })
      setScriptRevision(value => value + 1)
      toast.success(t('Funscript linked to this video'))
      setDroppedScript(null)
      onFunscriptChange?.()
    } catch (err) {
      toast.error(err?.response?.data?.detail || t('Could not link funscript'))
    } finally {
      setLinking(false)
    }
  }, [droppedScript, imageId, applyScriptLocally, onFunscriptChange, t])

  return (
    <div className="absolute inset-0 flex items-center justify-center" style={{ background: '#060606' }}
         onDragEnter={onScriptDragEnter}
         onDragOver={e => { if (imageId && isFileDrag(e)) e.preventDefault() }}
         onDragLeave={onScriptDragLeave}
         onDrop={onScriptDrop}>
      <input ref={scriptFileRef} type="file" accept=".funscript" className="hidden"
             onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) promptLinkFile(file) }} />

      {/* Drop hint */}
      {scriptDrag && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 pointer-events-none animate-fade-in"
             style={{ background: 'rgba(0,0,0,0.7)', border: '2px dashed color-mix(in srgb, var(--accent) 70%, transparent)', borderRadius: 12 }}>
          <Link2 size={34} style={{ color: 'color-mix(in srgb, var(--accent) 85%, white)' }} />
          <div style={{ fontSize: 18, fontWeight: 600, color: 'color-mix(in srgb, var(--accent) 85%, white)' }}><LocalizedText text={"Drop .funscript to link it to this video"} before=" " after=" " /></div>
        </div>
      )}

      {/* Link confirmation */}
      {droppedScript && (
        <div className="absolute inset-0 z-40 flex items-center justify-center"
             style={{ background: 'rgba(0,0,0,0.75)' }}
             onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}
             onDoubleClick={e => e.stopPropagation()}>
          <div className="rounded-[14px] p-5 flex flex-col gap-3 animate-modal-pop"
               style={{ width: 'min(400px, 90%)', background: 'var(--c-card, #1a1a1a)', border: '0.5px solid rgba(255,255,255,0.12)' }}>
            <div className="flex items-center gap-2">
              <Zap size={17} style={{ color: 'var(--c-pink)' }} />
              <span className="truncate" style={{ fontSize: 16, fontWeight: 600, color: 'rgba(255,255,255,0.9)' }}>
                {droppedScript.name}
              </span>
            </div>
            <div style={{ fontSize: 16, color: 'rgba(255,255,255,0.5)', lineHeight: 1.45 }}><LocalizedText text={"Link this script to the video permanently? It becomes this video's active script and is saved in your script repository (or next to the video when none is set)."} before=" " after=" " />
            </div>
            <button onMouseDown={linkDroppedScript} disabled={linking}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-[10px] cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--accent)', color: '#fff', fontSize: 16, fontWeight: 600 }}>
              {linking ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}<LocalizedText text={"Link permanently"} before=" " after=" " /></button>
            <button onMouseDown={() => { applyScriptLocally({ ...droppedScript.parsed, heatmap: computeHeatmap(droppedScript.parsed.actions) }); setDroppedScript(null) }}
                    className="w-full py-2.5 rounded-[10px] cursor-pointer"
                    style={{ background: 'rgba(255,255,255,0.07)', color: 'rgba(255,255,255,0.75)', fontSize: 16 }}><LocalizedText text={"Just play once (don't save)"} before=" " after=" " /></button>
            <button onMouseDown={() => setDroppedScript(null)}
                    className="w-full py-1.5 cursor-pointer"
                    style={{ background: 'transparent', color: 'rgba(255,255,255,0.4)', fontSize: 16 }}><LocalizedText text={"Cancel"} before=" " after=" " /></button>
          </div>
        </div>
      )}

      {/* Codec / format error overlay */}
      {videoError && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 px-8 text-center"
             style={{ background: 'rgba(0,0,0,0.85)' }}>
          <div style={{ fontSize: 36, lineHeight: 1 }}>🎬</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'rgba(255,255,255,0.85)', whiteSpace: 'pre-line' }}>
            {t(videoError)}
          </div>
          <button
            onClick={() => { setVideoError(null); videoRef.current?.load() }}
            style={{
              marginTop: 4, padding: '6px 18px', borderRadius: 8, fontSize: 16, cursor: 'pointer',
              background: 'color-mix(in srgb, var(--c-accent) 25%, transparent)', color: 'var(--c-accent-text)',
              border: '0.5px solid color-mix(in srgb, var(--c-accent) 40%, transparent)',
            }}><LocalizedText text={"Retry"} before=" " after=" " /></button>
        </div>
      )}

      {preparingVideo && !videoError && (
        <div data-video-loading role="status" aria-label={t('Loading video…')}
             className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none"
             style={{ background: '#000' }}>
          <Loader2 size={28} aria-hidden="true" className="animate-spin" style={{ color: 'var(--c-accent-text)' }} />
        </div>
      )}

      <VaultVideo
        ref={videoRef}
        src={playbackSrc}
        preloadKey={preloadKey}
        nextSrc={nextSrc}
        autoPlay loop={loopVideo}
        onEnded={onEnded}
        style={{
          width: '100%', height: '100%', objectFit: 'contain',
          outline: 'none', pointerEvents: 'none',
          transform: `translate(${videoPan.x}px, ${videoPan.y}px) scale(${videoZoom})`,
          transformOrigin: 'center center', transition: 'none',
        }}
        onPlay={handlePlay}
        onPause={handlePause}
        onError={handleVideoError}
        onLoadStart={() => {
          clearTimeout(preparingTimerRef.current)
          setPreparingVideo(true)
        }}
        onLoadedData={() => setPreparingVideo(false)}
        onTimeUpdate={() => {
          const v = videoRef.current
          if (!v) return
          const t = v.currentTime
          // Native `loop` seeks back to 0 without firing ended/seeked/play, so the
          // funscript scheduler is never re-armed. Detect the backward wrap and
          // re-arm device sync from the new position.
          if (lastTimeRef.current - t > 0.5) deviceService.onVideoSeek()
          lastTimeRef.current = t
          setTime(t)
        }}
        onLoadedMetadata={() => {
          const v = videoRef.current
          if (!v) return
          clearTimeout(preparingTimerRef.current)
          setDuration(v.duration)
          lastTimeRef.current = 0
          setVideoError(null)   // clear any previous error if a new src loaded OK
          // A fresh media element always loads at 1×; re-apply the rate the
          // user picked so it survives moving between videos.
          v.playbackRate = rate
          // Volume is one app-wide preference and survives navigation, reloads,
          // and switching between any of the Vault's video-player surfaces.
          v.volume = volume
          // Explicitly call play() — browsers occasionally ignore the autoPlay
          // attribute after rapid navigation, e.g. jumping between funscript videos.
          v.play().catch(() => {})
        }}
      />

      <div className="absolute bottom-0 left-0 right-0 z-30 px-5 pb-4 pt-14 pointer-events-none"
           style={{
             background: 'linear-gradient(to bottom, transparent, rgba(0,0,0,0.85))',
             opacity: isFullscreen && !showControls ? 0 : 1,
             transition: 'opacity 0.25s ease',
             pointerEvents: isFullscreen && !showControls ? 'none' : undefined,
           }}>
        <div className="pointer-events-auto"
             onMouseDown={e => e.stopPropagation()}
             onClick={e => e.stopPropagation()}
             onDoubleClick={e => e.stopPropagation()}>

           {funscript && (
             <>
               {/* The waveform is a time axis, so it must span exactly the same
                   width as the seek bar below it — anything sharing this row
                   shrinks it and the peaks stop lining up with the timeline. */}
               <div className="mb-1.5">
                 <ScriptHeatmap heatmap={funscript.heatmap} actions={funscript.axes?.L0 || funscript.actions} duration={duration} currentTime={time} onSeek={seekTo} height={36} rounded={5} />
               </div>
             </>
           )}

          <div ref={seekBarRef}
               className="mb-3 h-1.5 rounded-full cursor-pointer relative group"
               style={{ background: 'rgba(255,255,255,0.18)' }}>
            <div className="h-full rounded-full transition-none" style={{ width: `${pct}%`, background: 'var(--c-amber)' }} />
            <div className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                 style={{ left: `calc(${pct}% - 6px)`, background: '#EF9F27', boxShadow: '0 0 6px rgba(239,159,39,0.6)' }} />
          </div>

           <div className="flex items-center gap-2">
             <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
               <button onMouseDown={e => { e.stopPropagation(); toggleMute() }}
                       className="cursor-pointer flex-shrink-0 p-1"
                       style={{ color: 'rgba(255,255,255,0.6)' }}>
                {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume}
                     onMouseDown={e => e.stopPropagation()}
                     onChange={handleVolumeChange}
                     className="w-24 h-1.5 cursor-pointer accent-[var(--c-amber)]" />
              <button onMouseDown={e => { e.stopPropagation(); saveVideoLoop(!getSavedVideoLoop()) }}
                      title={t(loopVideo ? 'Loop on — stays on for every video until turned off' : 'Loop off — click to keep videos looping')}
                      aria-label={t(loopVideo ? 'Turn video loop off' : 'Turn video loop on')}
                      aria-pressed={loopVideo}
                      className="cursor-pointer flex-shrink-0 ml-1 p-1"
                      style={{ color: loopVideo ? 'var(--c-amber)' : 'rgba(255,255,255,0.35)' }}>
                {loopVideo ? <Repeat1 size={16} /> : <Repeat size={16} />}
              </button>
              {onToggleShuffle && (
                <button onMouseDown={e => { e.stopPropagation(); onToggleShuffle() }}
                        title={shuffle
                          ? 'Shuffle on — plays a random one from the current selection'
                          : 'Shuffle off — plays the next one in order'}
                        className="cursor-pointer flex-shrink-0 p-1"
                        style={{ color: shuffle ? 'var(--c-amber)' : 'rgba(255,255,255,0.35)' }}>
                  <Shuffle size={16} />
                </button>
              )}
               {deviceConnected && funscript && (
                 <button onMouseDown={e => { e.stopPropagation(); toggleScriptSync() }}
                        title={scriptSynced ? 'Device synced to script — click to disable' : 'Sync device to funscript'}
                        className="cursor-pointer flex-shrink-0 ml-1 px-2 py-0.5 rounded text-[16px] font-semibold flex items-center gap-1 transition-all"
                        style={scriptSynced
                          ? { background: 'color-mix(in srgb, var(--c-accent) 30%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 50%, transparent)' }
                          : { background: 'rgba(255,255,255,0.07)', color: 'rgba(255,255,255,0.4)', border: '0.5px solid rgba(255,255,255,0.12)' }}>
                   <Zap size={10} fill={scriptSynced ? 'currentColor' : 'none'} />
                   {scriptSynced ? 'Synced' : 'Sync'}
                 </button>
               )}
               {funscript && (
                 <FunscriptStatsPill funscript={funscript} duration={duration} />
               )}
               {imageId && !overrideFunscript && (
                 <ScriptVariantPicker scripts={scriptOptions} onPick={pickScript} busy={switchingScript}
                                      onPickLibrary={pickScript}
                                      onBrowse={() => scriptFileRef.current?.click()} />
               )}
               {funscript && localAxes.length > 1 && (
                 <div className="flex items-center gap-1.5 flex-wrap">
                   {localAxes.map(id => {
                     const on = funscriptAxes[id] !== false
                     return (
                       <button key={id}
                               onMouseDown={e => { e.stopPropagation(); setAxisEnabled(id, !on) }}
                               title={on ? `${AXIS_LABELS[id] || id} active — click to mute this axis`
                                         : `${AXIS_LABELS[id] || id} muted — click to enable`}
                               className="px-2 py-0.5 rounded-full text-[16px] font-semibold flex items-center gap-1 transition-all cursor-pointer"
                               style={on
                                 ? { background: 'color-mix(in srgb, var(--c-accent) 28%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 50%, transparent)' }
                                 : { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.35)', border: '0.5px solid rgba(255,255,255,0.1)' }}>
                         <span className="font-mono">{id}</span>
                         <span style={{ opacity: 0.7 }}>{AXIS_LABELS[id] || ''}</span>
                       </button>
                     )
                   })}
                 </div>
               )}
             </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button onMouseDown={e => { e.stopPropagation(); seek(-3) }}
                      className="text-[16px] px-3 py-1.5 rounded-[6px] cursor-pointer font-mono"
                      style={{ color: 'rgba(255,255,255,0.6)', background: 'rgba(255,255,255,0.1)' }}><LocalizedText text={"−3s"} before=" " after=" " /></button>
              <button onMouseDown={e => { e.stopPropagation(); togglePlay() }}
                      className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer flex-shrink-0"
                      style={{ background: 'rgba(255,255,255,0.2)', border: '0.5px solid rgba(255,255,255,0.3)' }}>
                {playing ? <Pause size={14} color="#fff" /> : <Play size={14} color="#fff" />}
              </button>
              <button onMouseDown={e => { e.stopPropagation(); seek(3) }}
                      className="text-[16px] px-3 py-1.5 rounded-[6px] cursor-pointer font-mono"
                      style={{ color: 'rgba(255,255,255,0.6)', background: 'rgba(255,255,255,0.1)' }}><LocalizedText text={"+3s"} before=" " after=" " /></button>
            </div>

             <div className="flex-1 min-w-0 flex items-center justify-end gap-2 text-[16px] font-mono tabular-nums"
                  style={{ color: 'rgba(255,255,255,0.5)' }}>
               {funscript && (
                 <FunscriptOffsetControl offsetMs={funscriptOffsetMs} onChange={handleOffsetChange} />
               )}
               {fmtTime(time)} / {fmtTime(duration)}
             </div>
          </div>
        </div>
      </div>
    </div>
  )
})

export default InlineVideoPlayer
