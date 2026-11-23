import { create } from 'zustand'
import { useDeviceStore } from './deviceStore'

let funscriptsApiPromise = null
function getFunscriptsApi() {
  // Keep the store importable in focused clock tests and in non-browser
  // surfaces; the actual request still goes through the shared API adapter.
  funscriptsApiPromise ||= import('../lib/api.js').then(module => module.funscriptsApi)
  return funscriptsApiPromise
}

// The independent player deliberately owns a queue of scripts, not media.
// Payloads are kept in memory because a funscript can be large; the small
// queue descriptors are enough to rehydrate the UI after a page navigation.
const QUEUE_KEY = 'vault_funscript_player_queue'
const QUEUE_LIMIT = 200
// Previous restarts the current script when it has played longer than this.
const RESTART_THRESHOLD_S = 3

// Only what the queue UI needs; heatmaps and analysis stay on the server.
function descriptor(script) {
  const { payload, heatmap, waveform, waveform_points, manualTags, metaTags, tags, metadata, sourceVideo, source_video, source_image, ...rest } = script || {}
  return {
    id: rest.id, title: rest.title, name: rest.name, duration: rest.duration,
    path: rest.path, axes: rest.axes, image_id: rest.image_id ?? rest.source_image_id ?? null,
  }
}

function readQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]')
    return Array.isArray(raw) ? raw.slice(0, QUEUE_LIMIT) : []
  } catch { return [] }
}

function writeQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.map(descriptor)))
  } catch (_) {}
}

function scriptKey(script) {
  return String(script?.id ?? script?.funscript_id ?? script?.path ?? script?.funscript_path ?? script?.name ?? Math.random())
}

function normalizeScript(script) {
  const item = descriptor(script)
  item.id = scriptKey(script)
  item.title = script?.title || script?.name || script?.filename || 'Untitled funscript'
  return item
}

export const useFunscriptPlayerStore = create((set, get) => {
  const callbacks = () => ({
    onTime: (time, total) => set({ currentTime: time, duration: total || get().duration }),
    onPause: () => set({ playing: false, status: 'paused' }),
    onEnd: () => {
      set({ playing: false, status: 'ended', currentTime: get().duration })
      // A queue plays through: advance unless this was the last script.
      const s = get()
      if (s.queue.length > 1 && (s.shuffle || s.currentIndex < s.queue.length - 1)) {
        setTimeout(() => { if (get().status === 'ended') get().next() }, 400)
      }
    },
    onError: (error) => set({ playing: false, status: 'error', error: String(error) }),
  })

  const params = () => {
    const s = get()
    return { speed: s.speed, range: s.range, intensity: s.intensity, axisEnabled: s.axisEnabled, loop: s.loop, loopRegion: s.loopRegion }
  }

  return {
    current: null,
    payload: null,
    queue: readQueue(),
    currentIndex: -1,
    playing: false,
    loading: false,
    error: null,
    compatibilityWarning: null,
    status: 'idle', // idle | loading | ready | playing | paused | ended | error
    preview: false,  // true while the clock runs without a connected device
    currentTime: 0,
    duration: 0,
    loop: false,
    loopRegion: null,
    shuffle: false,
    speed: 1,
    range: { min: 0, max: 100 },
    intensity: 1,
    axisEnabled: {},
    expanded: false,
    dockHidden: false,
    dockEdge: 'right',
    dockOffset: 50,

    setExpanded: (expanded) => set({ expanded: !!expanded }),
    setDockHidden: (dockHidden) => set({ dockHidden: !!dockHidden }),
    setDockPosition: (dockEdge, dockOffset = 50) => set({
      dockEdge: ['top', 'right', 'bottom', 'left'].includes(dockEdge) ? dockEdge : 'right',
      dockOffset: Math.max(8, Math.min(92, Number(dockOffset) || 50)),
    }),
    setError: (error) => set({ error: error ? String(error) : null, status: error ? 'error' : get().status }),

    /** Append to the end of the queue. Returns false when already queued. */
    addToQueue: (script) => {
      const item = normalizeScript(script)
      const queue = get().queue
      if (queue.some(s => s.id === item.id)) return false
      const next = [...queue, item].slice(-QUEUE_LIMIT)
      writeQueue(next)
      set({ queue: next })
      return true
    },
    // Back-compat name used by older callers.
    enqueue: (script) => { get().addToQueue(script); return normalizeScript(script) },

    removeFromQueue: (id) => {
      const previous = get().queue
      const removedIndex = previous.findIndex(s => s.id === id)
      const queue = previous.filter(s => s.id !== id)
      const oldIndex = get().currentIndex
      const currentIndex = removedIndex >= 0 && removedIndex < oldIndex
        ? oldIndex - 1
        : Math.min(oldIndex, queue.length - 1)
      writeQueue(queue)
      set({ queue, currentIndex })
    },
    moveInQueue: (from, to) => {
      const queue = [...get().queue]
      if (from < 0 || to < 0 || from >= queue.length || to >= queue.length || from === to) return
      const [item] = queue.splice(from, 1)
      queue.splice(to, 0, item)
      const current = get().currentIndex
      let currentIndex = current
      if (current === from) currentIndex = to
      else if (from < current && to >= current) currentIndex = current - 1
      else if (from > current && to <= current) currentIndex = current + 1
      writeQueue(queue)
      set({ queue, currentIndex })
    },
    clearQueue: () => {
      const current = get().current
      const queue = current ? get().queue.filter(s => s.id === current.id) : []
      writeQueue(queue)
      set({ queue, currentIndex: queue.length ? 0 : -1 })
    },
    setQueue: (queue) => {
      const normalized = (queue || []).map(normalizeScript).slice(0, QUEUE_LIMIT)
      writeQueue(normalized)
      set({ queue: normalized, currentIndex: normalized.length ? 0 : -1 })
    },
    setCurrentIndex: (currentIndex) => set({ currentIndex }),

    setCurrentTime: (currentTime) => set({ currentTime: Math.max(0, Number(currentTime) || 0) }),
    setDuration: (duration) => set({ duration: Math.max(0, Number(duration) || 0) }),
    setLoop: (loop) => {
      set({ loop: !!loop })
      try { get()._service?.setIndependentFunscriptParams({ loop: !!loop }) } catch (_) {}
    },
    setLoopRegion: (loopRegion) => {
      const region = loopRegion && loopRegion.end > loopRegion.start ? loopRegion : null
      set({ loopRegion: region, ...(region ? { loop: true } : {}) })
      try { get()._service?.setIndependentFunscriptParams({ loopRegion: region, ...(region ? { loop: true } : {}) }) } catch (_) {}
    },
    setShuffle: (shuffle) => set({ shuffle: !!shuffle }),
    setSpeed: (speed) => {
      const v = Math.max(0.25, Math.min(3, Number(speed) || 1))
      set({ speed: v })
      try { get()._service?.setIndependentFunscriptParams({ speed: v }) } catch (_) {}
    },
    setRange: (range) => {
      const min = Math.max(0, Math.min(100, Number(range?.min ?? get().range.min)))
      const max = Math.max(min, Math.min(100, Number(range?.max ?? get().range.max)))
      set({ range: { min, max } })
      try { get()._service?.setIndependentFunscriptParams({ range: { min, max } }) } catch (_) {}
    },
    setIntensity: (intensity) => {
      const v = Math.max(0, Math.min(2, Number.isFinite(Number(intensity)) ? Number(intensity) : 1))
      set({ intensity: v })
      try { get()._service?.setIndependentFunscriptParams({ intensity: v }) } catch (_) {}
    },
    setAxisEnabled: (axis, enabled) => {
      const axisEnabled = { ...get().axisEnabled, [axis]: !!enabled }
      set({ axisEnabled })
      try { get()._service?.setIndependentFunscriptParams({ axisEnabled }) } catch (_) {}
    },

    // Called by Funscripts and collection surfaces. Without a connected device
    // the script plays as a preview (visual only) so it can still be checked.
    loadAndPlay: async (script, { insert = true } = {}) => {
      const item = normalizeScript(script)
      set({ loading: true, error: null, status: 'loading' })
      try {
        let payload = script?.payload || null
        if (!payload && item.id && /^\d+$/.test(String(item.id))) {
          const api = await getFunscriptsApi()
          payload = (await api.payload(item.id)).data
        }
        if (!payload) throw new Error('This funscript has no playable payload')
        const service = get()._service
        if (!service) throw new Error('Funscript device service is unavailable')
        // Playing something not yet queued slots it in right after the
        // current script instead of growing the end of the queue forever.
        let queue = get().queue
        let currentIndex = queue.findIndex(s => s.id === item.id)
        if (currentIndex < 0 && insert) {
          const at = Math.min(queue.length, Math.max(0, get().currentIndex + 1))
          queue = [...queue.slice(0, at), item, ...queue.slice(at)].slice(0, QUEUE_LIMIT)
          currentIndex = at
          writeQueue(queue)
        }
        const duration = Number(payload.duration || item.duration || 0) || service.getIndependentFunscriptDuration(payload)
        const preview = useDeviceStore.getState().status !== 'connected'
        set({ queue, current: item, payload, currentIndex, duration, currentTime: 0, loading: false, playing: true, status: 'playing', compatibilityWarning: null, loopRegion: null })
        const started = service.startIndependentFunscript(payload, { startTime: 0, ...params(), loopRegion: null, preview: true, ...callbacks() })
        if (!started) throw new Error(service.getIndependentFunscriptError?.() || 'Could not start the script')
        set({ preview: !!preview })
        // Last-played is recorded once the clock owns playback; a failure
        // here must never interrupt it.
        if (!preview && /^\d+$/.test(String(item.id))) getFunscriptsApi().then(api => api.markPlayed(item.id)).catch(() => {})
        return item
      } catch (error) {
        set({ loading: false, playing: false, status: 'error', error: error?.message || String(error) })
        return null
      }
    },

    playScript: async (script) => get().loadAndPlay(script),
    /** Replace the queue with these scripts and start the first one. */
    playList: async (scripts) => {
      const list = (scripts || []).filter(Boolean)
      if (!list.length) return null
      get().setQueue(list)
      return get().loadAndPlay(list[0])
    },
    play: () => {
      const s = get()
      if (!s.payload || !s._service) return false
      const startTime = s.status === 'ended' ? 0 : s.currentTime
      const ok = s._service.startIndependentFunscript(s.payload, { startTime, ...params(), preview: true, ...callbacks() })
      if (ok) set({ playing: true, status: 'playing', currentTime: startTime, preview: useDeviceStore.getState().status !== 'connected' })
      return ok
    },
    pause: () => {
      get()._service?.pauseIndependentFunscript()
      set({ playing: false, status: 'paused' })
    },
    stopOutput: () => {
      get()._service?.stop()
      set({ playing: false, status: get().payload ? 'paused' : 'idle' })
    },
    seek: (seconds) => {
      const next = Math.max(0, Math.min(get().duration || Infinity, Number(seconds) || 0))
      set({ currentTime: next })
      get()._service?.seekIndependentFunscript(next)
    },
    next: async () => {
      const s = get()
      if (!s.queue.length) return null
      let idx = (s.currentIndex + 1) % s.queue.length
      if (s.shuffle && s.queue.length > 1) {
        do { idx = Math.floor(Math.random() * s.queue.length) } while (idx === s.currentIndex)
      }
      return get().loadAndPlay(s.queue[idx], { insert: false })
    },
    previous: async () => {
      const s = get()
      if (s.payload && s.currentTime > RESTART_THRESHOLD_S) { get().seek(0); return s.current }
      if (!s.queue.length) return null
      const idx = (s.currentIndex - 1 + s.queue.length) % s.queue.length
      return get().loadAndPlay(s.queue[idx], { insert: false })
    },

    // Internal service injection avoids an import cycle and makes the store easy
    // to exercise with a fake scheduler in focused tests.
    _service: null,
    attachService: (service) => set({ _service: service }),
  }
})
