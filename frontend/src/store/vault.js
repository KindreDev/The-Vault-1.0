import { create } from 'zustand'
import { gamiApi } from '../lib/api'
import { HOTKEY_DEFAULTS, HOTKEY_SETTING_DEFAULTS } from '../lib/hotkeys'

// Stored bindings are merged over the defaults so an action added later picks
// up its default binding instead of coming back unbound.
function _readHotkeys() {
  try {
    const raw = localStorage.getItem('vault_hotkeys')
    if (raw) return { ...HOTKEY_DEFAULTS, ...JSON.parse(raw) }
    // First run since hotkeys became a shared system: adopt the standalone
    // finisher key that used to live in the device store.
    const legacyFinisher = localStorage.getItem('vault_finisher_hotkey')
    const seeded = { ...HOTKEY_DEFAULTS }
    if (legacyFinisher) seeded.finisher = legacyFinisher.toLowerCase()
    return seeded
  } catch { return { ...HOTKEY_DEFAULTS } }
}

function _readHotkeySettings() {
  try {
    const raw = localStorage.getItem('vault_hotkey_settings')
    return raw ? { ...HOTKEY_SETTING_DEFAULTS, ...JSON.parse(raw) } : { ...HOTKEY_SETTING_DEFAULTS }
  } catch { return { ...HOTKEY_SETTING_DEFAULTS } }
}

// ── IndexedDB helpers (no size limit — used for glass background image) ────
const IDB_DB = 'vault_ui'
const IDB_STORE = 'blobs'

function _idbOpen() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(IDB_DB, 1)
    req.onupgradeneeded = e => e.target.result.createObjectStore(IDB_STORE)
    req.onsuccess = e => res(e.target.result)
    req.onerror = rej
  })
}
async function idbPut(key, value) {
  const db = await _idbOpen()
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(value, key)
    tx.oncomplete = res; tx.onerror = rej
  })
}
async function idbGet(key) {
  const db = await _idbOpen()
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readonly')
    const req = tx.objectStore(IDB_STORE).get(key)
    req.onsuccess = () => res(req.result ?? null)
    req.onerror = rej
  })
}
async function idbDelete(key) {
  const db = await _idbOpen()
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).delete(key)
    tx.oncomplete = res; tx.onerror = rej
  })
}

// ── Color themes ───────────────────────────────────────────────────────────────
export const PALETTES = [
  {
    id: 'vault',    label: 'Vault',
    accent: '#7F77DD', pink: '#D4537E', amber: '#BA7517', green: '#1D9E75',
    bg: '#0e0e0e', surface: '#141414', card: '#1e1e1e',
  },
  {
    id: 'abyss',   label: 'Abyss',
    accent: '#6B6FE8', pink: '#CC55A8', amber: '#AA7012', green: '#1A8E6A',
    bg: '#080810', surface: '#0d0d1a', card: '#14142a',
  },
  {
    id: 'crimson', label: 'Crimson',
    accent: '#C45370', pink: '#E06090', amber: '#BA6A17', green: '#1DA87A',
    bg: '#0d0808', surface: '#160f0f', card: '#201516',
  },
  {
    id: 'ocean',   label: 'Ocean',
    accent: '#4A9ED9', pink: '#5B7FD4', amber: '#3D9EAA', green: '#2DA87A',
    bg: '#070c12', surface: '#0c1318', card: '#121c24',
  },
  {
    id: 'emerald', label: 'Emerald',
    accent: '#2DB87C', pink: '#CC5F88', amber: '#B88630', green: '#35D490',
    bg: '#060d09', surface: '#0a1410', card: '#111d15',
  },
  {
    id: 'sakura',  label: 'Sakura',
    accent: '#C45FD4', pink: '#E054A0', amber: '#C4703A', green: '#4AAA78',
    bg: '#0e080d', surface: '#160f15', card: '#1e141d',
  },
  {
    id: 'gold',    label: 'Gold',
    accent: '#C4A043', pink: '#D46B70', amber: '#E09D30', green: '#48BA8A',
    bg: '#0c0c0a', surface: '#141310', card: '#1e1c14',
  },
  {
    id: 'neon',    label: 'Neon',
    accent: '#00F5D4', pink: '#F72585', amber: '#F5A623', green: '#00F5D4',
    bg: '#020202', surface: '#080808', card: '#0f0f0f',
  },
  {
    id: 'sunset',  label: 'Sunset',
    accent: '#FF6B35', pink: '#F7244F', amber: '#FFAA00', green: '#06D6A0',
    bg: '#0d0805', surface: '#160e08', card: '#1e1410',
  },
  {
    id: 'rose',    label: 'Rose',
    accent: '#FF85A1', pink: '#FF4D6D', amber: '#FFAD60', green: '#52B788',
    bg: '#0d080a', surface: '#160d10', card: '#1e1318',
  },
  {
    id: 'matrix',  label: 'Matrix',
    accent: '#00FF41', pink: '#00CC33', amber: '#00FF41', green: '#00FF41',
    bg: '#000300', surface: '#020a02', card: '#041204',
  },
  {
    id: 'dracula', label: 'Dracula',
    accent: '#BD93F9', pink: '#FF79C6', amber: '#FFB86C', green: '#50FA7B',
    bg: '#0d0d14', surface: '#12121c', card: '#191928',
  },
  {
    id: 'cyberpunk', label: 'Cyberpunk',
    accent: '#FF00CC', pink: '#FF0077', amber: '#FFE000', green: '#00FF9F',
    bg: '#030005', surface: '#060010', card: '#0C0018',
  },
  {
    id: 'cyber-gold', label: 'Cyber Gold',
    accent: '#FFE600', pink: '#FF4F8B', amber: '#FFE600', green: '#00FFCC',
    bg: '#030300', surface: '#060600', card: '#0C0C00',
  },
  {
    id: 'glass', label: 'Glass',
    accent: '#A0B4D0', pink: '#C4A0B4', amber: '#C4B890', green: '#90C4B0',
    bg: '#1c1c1e', surface: 'rgba(0,0,0,0.55)', card: 'rgba(0,0,0,0.45)',
  },
]

// The Glass backdrop is painted from a blob: URL, never the stored data: URL.
// A 30+ MB data URL in body's inline style made every computed-style read of
// body's background copy the whole image string (~2 s freeze per video open).
let glassObjectUrl = null
let glassPaintToken = 0
function releaseGlassObjectUrl() {
  if (glassObjectUrl) URL.revokeObjectURL(glassObjectUrl)
  glassObjectUrl = null
}

function applyPalette(p) {
  const r = document.documentElement
  r.style.setProperty('--accent',   p.accent)
  r.style.setProperty('--c-accent', p.accent)
  r.style.setProperty('--c-pink',   p.pink)
  r.style.setProperty('--c-amber',  p.amber)
  r.style.setProperty('--c-green',  p.green)
  r.style.setProperty('--c-surface',p.surface)
  r.style.setProperty('--c-card',   p.card)
  if (p.id === 'glass') {
    r.style.setProperty('--c-bg', 'transparent')
    document.body.style.background = '#1c1c1e'  // dark gray default; overridden async by loadGlassBackground()
  } else {
    glassPaintToken++  // drop any Glass backdrop still being decoded
    releaseGlassObjectUrl()
    r.style.setProperty('--c-bg', p.bg)
    document.body.style.background = p.bg
  }
  document.body.setAttribute('data-theme', p.id)
}

// ── Fonts ──────────────────────────────────────────────────────────────────────
export const FONTS = [
  { id: 'system',   label: 'System',    family: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
  { id: 'mono',     label: 'Terminal',  family: "'Consolas', 'Courier New', monospace" },
  { id: 'serif',    label: 'Editorial', family: "Georgia, 'Times New Roman', serif" },
  { id: 'comic',    label: 'Comic Sans',family: "'Comic Sans MS', 'Comic Sans', cursive" },
  { id: 'rounded',  label: 'Rounded',   family: "'Nunito', system-ui, sans-serif",
    googleFont: 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700;800&display=swap' },
]

export const themePackFontOption = (packId, label) => ({
  id: `pack:${packId}`,
  label: label || 'Theme font',
  family: `"VaultPack-${packId}", system-ui, sans-serif`,
})

function applyFont(f) {
  if (f.googleFont && !document.getElementById(`gf-${f.id}`)) {
    const link = document.createElement('link')
    link.id   = `gf-${f.id}`
    link.rel  = 'stylesheet'
    link.href = f.googleFont
    document.head.appendChild(link)
  }
  document.documentElement.style.setProperty('--vault-font', f.family)
  document.body.style.fontFamily = f.family
}

// ── Animation speed ────────────────────────────────────────────────────────────
const ANIM_STYLE_ID = 'vault-anim-override'

function applyAnimSpeed(speed) {
  let el = document.getElementById(ANIM_STYLE_ID)
  if (!el) {
    el = document.createElement('style')
    el.id = ANIM_STYLE_ID
    document.head.appendChild(el)
  }
  if (speed === 'off') {
    el.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'
  } else if (speed === 'reduced') {
    el.textContent = '*, *::before, *::after { transition-duration: 0.08s !important; animation-duration: 0.15s !important; }'
  } else {
    el.textContent = ''
  }
}

const savedPaletteId = localStorage.getItem('vault_palette') || 'vault'
function savedPackPalette() {
  if (!savedPaletteId.startsWith('pack:')) return null
  try {
    const parsed = JSON.parse(localStorage.getItem('vault_custom_palette') || 'null')
    return parsed?.id === savedPaletteId ? parsed : null
  } catch { return null }
}
const initialPalette = PALETTES.find(p => p.id === savedPaletteId) || savedPackPalette() || PALETTES[0]

const savedFontId      = localStorage.getItem('vault_font') || 'system'
const initialFont      = FONTS.find(f => f.id === savedFontId) ||
  (savedFontId === initialPalette.id && savedFontId.startsWith('pack:')
    ? themePackFontOption(savedFontId.slice(5), 'Theme font') : FONTS[0])
const savedAnimSpeed   = localStorage.getItem('vault_anim_speed') || 'full'
const savedVaultName   = localStorage.getItem('vault_name') || 'The Vault'
const savedConfetti    = localStorage.getItem('vault_confetti') !== 'false'
const savedSessionGlow   = localStorage.getItem('vault_session_glow') || 'var(--c-pink)'
// Resolves to the URL now painted (blob: when possible), or null when cleared
// or superseded by a newer paint/theme change.
async function applyGlassBackground(dataUrl) {
  const token = ++glassPaintToken
  let url = dataUrl || ''
  if (url.startsWith('data:')) {
    try { url = URL.createObjectURL(await (await fetch(url)).blob()) } catch { /* paint the data URL */ }
  }
  if (token !== glassPaintToken) {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    return null
  }
  releaseGlassObjectUrl()
  if (url.startsWith('blob:')) glassObjectUrl = url
  document.body.style.background = url ? `url("${url}") center/cover no-repeat fixed` : '#1c1c1e'
  return url || null
}

// Called from Layout on mount — async IDB read, no size limit
export async function loadGlassBackground() {
  const hasCustom = localStorage.getItem('vault_glass_bg') === '1'
  if (!hasCustom) return
  try {
    let dataUrl = null
    try { dataUrl = await idbGet('glass_bg') } catch (e) {
      console.warn('Could not read Glass background from IDB', e)
    }
    dataUrl ||= localStorage.getItem('vault_glass_bg_data')
    // A theme can change while IndexedDB is being read. Only paint the
    // custom backdrop if Glass is still the active theme when the read
    // completes; otherwise a stale async result can leak into another theme.
    if (dataUrl && document.body.getAttribute('data-theme') === 'glass') {
      const url = await applyGlassBackground(dataUrl)
      if (url && document.body.getAttribute('data-theme') === 'glass') {
        useVaultStore.setState({ glassBackground: true, glassBackgroundUrl: url })
      }
    }
  } catch (e) {
    console.warn('Could not load glass background from IDB', e)
  }
}


function applySessionGlow(color) {
  document.documentElement.style.setProperty('--session-glow', color)
}

// ── Goon session liveness ─────────────────────────────────────────────────────
// An active session is persisted so a refresh or a browser switch doesn't kill
// it. That persistence had no liveness signal, so closing the app mid-session
// and reopening it two days later produced a two-day session: elapsed time was
// simply `now - startAt`, and nothing knew the app hadn't been running.
//
// The fix is a heartbeat — while a session runs the app stamps the clock every
// SESSION_HEARTBEAT_MS. On startup, a heartbeat older than SESSION_STALE_MS
// means the app was not running, so the session is not resumed. It is held as a
// `staleSession` for the user to confirm, and `lastSeen` is the honest upper
// bound on how long it actually ran.
export const SESSION_HEARTBEAT_MS = 30 * 1000
export const SESSION_STALE_MS     = 5 * 60 * 1000

function readSessionBoot() {
  const active  = localStorage.getItem('vault_session_active') === 'true'
  const startAt = parseInt(localStorage.getItem('vault_session_start_at') || '0', 10) || null
  if (!active || !startAt) {
    return { sessionActive: false, sessionStartAt: null, staleSession: null }
  }
  // Sessions predating the heartbeat have no stamp — fall back to startAt,
  // which correctly flags a long-abandoned one as stale.
  const lastSeen = parseInt(localStorage.getItem('vault_session_last_seen') || '0', 10) || startAt

  if (Date.now() - lastSeen <= SESSION_STALE_MS) {
    return { sessionActive: true, sessionStartAt: startAt, staleSession: null }
  }
  // Deliberately NOT resumed: leaving sessionActive true would let the running
  // clock show the dead time before the user ever sees the prompt. The
  // localStorage keys stay put until it is resolved, so a refresh mid-prompt
  // doesn't lose the session.
  return {
    sessionActive: false,
    sessionStartAt: null,
    staleSession: { startAt, lastSeen, elapsedMs: Math.max(0, lastSeen - startAt) },
  }
}

const sessionBoot = readSessionBoot()

// ── Synchronous startup application ───────────────────────────────────────────
// Apply stored theme settings immediately at module-load time so there is no
// flash of the default Inter font / default palette before the Layout useEffect
// fires.  The Layout useEffect still calls applyStoredPalette() as a safe
// secondary pass, but this handles the visible first paint.
applyPalette(initialPalette)
applyFont(initialFont)
applyAnimSpeed(savedAnimSpeed)
applySessionGlow(savedSessionGlow)

export const useVaultStore = create((set, get) => ({
  // Profile
  profile: null,
  setProfile: (p) => set({ profile: p }),

  // XP toast queue
  xpToasts: [],
  addXpToast: (msg) => {
    const id = Date.now() + Math.random()
    set(s => ({ xpToasts: [...s.xpToasts, { id, msg, type: 'xp' }] }))
    setTimeout(() => set(s => ({ xpToasts: s.xpToasts.filter(t => t.id !== id) })), 4500)
  },

  // Credits toast queue (amber)
  addCreditToast: (msg) => {
    const id = Date.now() + Math.random()
    set(s => ({ xpToasts: [...s.xpToasts, { id, msg, type: 'credits' }] }))
    setTimeout(() => set(s => ({ xpToasts: s.xpToasts.filter(t => t.id !== id) })), 4500)
  },

  // Pack reward banner — shown when daily/weekly completion bonus fires
  addPackToast: (packType, quantity) => {
    const id = Date.now() + Math.random()
    set(s => ({ xpToasts: [...s.xpToasts, { id, packType, quantity, type: 'pack' }] }))
    setTimeout(() => set(s => ({ xpToasts: s.xpToasts.filter(t => t.id !== id) })), 6000)
  },

  // Level-up cinematic overlay
  levelUpData: null,   // { level, title } or null
  triggerLevelUp: (level, title) => set({ levelUpData: { level, title } }),
  dismissLevelUp: () => set({ levelUpData: null }),

  // Active image viewer
  viewerGalleryId: null,
  viewerImageIdx: 0,
  openViewer: (galleryId, idx = 0) => set({ viewerGalleryId: galleryId, viewerImageIdx: idx }),
  closeViewer: () => set({ viewerGalleryId: null, viewerImageIdx: 0 }),

  // Playlist panel state
  panels: [
    { id: 1, sourceType: 'gallery', sourceId: null, name: 'Panel 1', interval: 8, playing: true },
    { id: 2, sourceType: 'gallery', sourceId: null, name: 'Panel 2', interval: 5, playing: true },
    { id: 3, sourceType: 'gallery', sourceId: null, name: 'Panel 3', interval: 12, playing: true },
  ],
  panelCount: 3,
  setPanelCount: (n) => set({ panelCount: n }),
  updatePanel: (id, data) => set(s => ({
    panels: s.panels.map(p => p.id === id ? { ...p, ...data } : p)
  })),

  // ── Visible media registry ──────────────────────────────────────────────────
  // Which image is on screen right now, per surface. Keys are stable strings:
  // 'viewer' for the gallery image viewer, 'panel-<id>' for each playlist panel
  // cell. Surfaces register on image change and unregister on unmount.
  //
  // Edge Mode reads this to credit every visible image when an edge fires, and
  // the log-cum hotkey uses it to know what you are actually looking at. Kept
  // as a plain object (not a Map) so Zustand equality checks behave.
  // Per surface: { current, previous }. Previous matters because when you
  // finish on a panel wall, the shot before is usually what pushed you over and
  // the one on screen was just the finisher — both deserve the credit.
  visibleMedia: {},
  // The surface last interacted with — used when an action needs exactly one
  // target rather than everything on screen.
  //
  // Two layers, because hover and intent are not the same thing. Hover sets
  // focusedSurface as it always has, which is right for a single viewer and for
  // "whatever the mouse last crossed". But on the panel wall a keypress must
  // land somewhere predictable, and with lubed hands the mouse is nowhere near
  // where you want the key to go. So a click PINS a panel: the ring stays on it
  // and every keystroke targets it until you pin another. Hover is only
  // consulted while nothing is pinned, which keeps first-run behaviour
  // (including the log-cum hotkey) exactly as it was.
  focusedSurface: null,
  pinnedSurface:  null,

  registerVisible: (key, imageId) => set(s => {
    const entry = s.visibleMedia[key]
    if (entry?.current === imageId) return s
    return {
      visibleMedia: {
        ...s.visibleMedia,
        [key]: { current: imageId, previous: entry?.current ?? null },
      },
    }
  }),
  unregisterVisible: (key) => set(s => {
    if (!(key in s.visibleMedia)) return s
    const next = { ...s.visibleMedia }
    delete next[key]
    return {
      visibleMedia:   next,
      focusedSurface: s.focusedSurface === key ? null : s.focusedSurface,
      pinnedSurface:  s.pinnedSurface  === key ? null : s.pinnedSurface,
    }
  }),
  setFocusedSurface: (key) => set({ focusedSurface: key }),
  pinSurface:        (key) => set({ pinnedSurface: key, focusedSurface: key }),
  clearPinnedSurface: ()   => set({ pinnedSurface: null }),

  // The surface keyboard actions should act on: the pinned one if there is one,
  // otherwise whatever the mouse last touched.
  getActiveSurface: () => {
    const s = get()
    const pinned = s.pinnedSurface && s.visibleMedia[s.pinnedSurface] ? s.pinnedSurface : null
    return pinned ?? s.focusedSurface ?? null
  },

  // Last count change made outside a viewer's own mutation (currently the
  // log-cum hotkey). Viewers keep their counters in local state, so without
  // this a hotkey press would land on the server but leave the number frozen
  // on screen. { imageId, cumCount } — replaced, never accumulated.
  lastCountPing: null,
  pingCount: (imageId, cumCount) => set({ lastCountPing: { imageId, cumCount } }),

  // Same trick for star ratings, which the number keys change from outside any
  // viewer's own mutation. { imageId, rating } — replaced, never accumulated.
  lastRatingPing: null,
  pingRating: (imageId, rating) => set({ lastRatingPing: { imageId, rating, at: Date.now() } }),

  // The last file a 💦 was credited to. Lets the repeat hotkey land a second
  // orgasm on the same file after the slideshow has already moved on.
  lastCumImageId: null,
  setLastCumImageId: (imageId) => set({ lastCumImageId: imageId }),

  // All distinct image ids currently on screen. Used by Edge Mode, which is
  // about the moment it fires — only what is actually up right now.
  getVisibleImageIds: () => [...new Set(
    Object.values(get().visibleMedia).map(e => e?.current).filter(Boolean)
  )],

  // What an orgasm should be credited to.
  //
  // On a single viewer that is just the photo you finished on. On a panel wall
  // it is every panel's current shot AND the one before it on each panel —
  // finishing is rarely down to one image, and the previous shot is usually the
  // one that did the work. Automatic on multi-surface layouts; `includePrevious`
  // forces it either way.
  getOrgasmImageIds: (includePrevious = null) => {
    const surfaces = Object.values(get().visibleMedia)
    const wall = includePrevious ?? surfaces.length > 1
    const ids = []
    for (const e of surfaces) {
      if (e?.current) ids.push(e.current)
      if (wall && e?.previous) ids.push(e.previous)
    }
    return [...new Set(ids)]
  },

  // The single image an action should target: the focused surface if there is
  // one, otherwise the viewer, otherwise whatever registered first.
  getFocusedImageId: () => {
    const s = get()
    const active  = s.getActiveSurface()
    const byFocus = active ? s.visibleMedia[active]?.current : null
    return byFocus ?? s.visibleMedia.viewer?.current
           ?? Object.values(s.visibleMedia).map(e => e?.current).find(Boolean) ?? null
  },

  // Playlist queue — files or galleries queued for the panel viewer
  // Item format: { id: string (e.g. 'img-1' or 'gal-1'), type: 'image'|'gallery', media: Object, images?: Array }
  // Compatibility for older queue callers: there is no arbitrary entry cap.
  // The picker bounds its browsed results independently through pagination.
  MULTIVIEWER_MAX: Infinity,
  multiViewerQueue: [],
  addToMultiViewer: (item) => {
    const s = get()
    if (s.multiViewerQueue.some(q => q.id === item.id)) return false  // already queued
    set(st => ({ multiViewerQueue: [...st.multiViewerQueue, item] }))
    return true
  },
  removeFromMultiViewer: (id) =>
    set(s => ({ multiViewerQueue: s.multiViewerQueue.filter(q => q.id !== id) })),
  clearMultiViewer: () => set({ multiViewerQueue: [] }),
  // Replace or extend the queue wholesale — used when loading a saved playlist.
  // Queue ids must stay unique: manualAssignments keys off them and
  // removeFromMultiViewer filters by them, so a repeated id would pin/remove
  // both copies at once (and collide as a React key). Note this only collapses
  // the *same* gallery/file appearing twice — a photo that exists in two
  // different galleries is two different rows and still plays once per copy.
  setMultiViewerQueue: (items) => set(s => {
    const seen = new Set()
    const unique = items.filter(i => !seen.has(i.id) && seen.add(i.id))
    return { multiViewerQueue: unique }
  }),
  appendMultiViewerQueue: (items) => set(s => {
    const have = new Set(s.multiViewerQueue.map(q => q.id))
    const fresh = items.filter(i => !have.has(i.id) && have.add(i.id))
    return { multiViewerQueue: [...s.multiViewerQueue, ...fresh] }
  }),
  reorderMultiViewer: (from, to) => set(s => {
    const q = [...s.multiViewerQueue]
    const [moved] = q.splice(from, 1)
    q.splice(to, 0, moved)
    return { multiViewerQueue: q }
  }),

  // Scan status
  scanRunning: false,
  setScanRunning: (v) => set({ scanRunning: v }),

  // Theme accent (legacy single-color — now palette-driven)
  accentColor: initialPalette.accent,
  setAccentColor: (c) => {
    set({ accentColor: c })
    document.documentElement.style.setProperty('--accent', c)
    document.documentElement.style.setProperty('--c-accent', c)
  },

  // UI scale — applied as CSS zoom on the whole page
  uiScale: parseFloat(localStorage.getItem('vault_ui_scale') || '1'),
  setUiScale: (v) => {
    const clamped = Math.round(Math.max(0.7, Math.min(1.4, v)) * 100) / 100
    localStorage.setItem('vault_ui_scale', String(clamped))
    document.documentElement.style.zoom = clamped
    set({ uiScale: clamped })
  },

  // Color palette
  palette: initialPalette,
  setPalette: (p) => {
    if (get().font.id.startsWith('pack:') && get().font.id !== p.id) get().setFont(FONTS[0])
    localStorage.setItem('vault_palette', p.id)
    if (p.id.startsWith('pack:')) localStorage.setItem('vault_custom_palette', JSON.stringify(p))
    applyPalette(p)
    // Re-entering Glass resets the body to its fallback colour first. Reload
    // the persisted image so switching themes does not make the selection
    // appear to disappear.
    if (p.id === 'glass') loadGlassBackground()
    set({ palette: p, accentColor: p.accent })
    gamiApi.updateProfile({ theme_accent: p.accent }).catch(() => {})
  },
  applyStoredPalette: () => {
    applyPalette(initialPalette)
    applyFont(initialFont)
    applyAnimSpeed(savedAnimSpeed)
    applySessionGlow(savedSessionGlow)
    // glass background is loaded async in Layout via loadGlassBackground()
  },

  // Font
  font: initialFont,
  setFont: (f) => {
    localStorage.setItem('vault_font', f.id)
    applyFont(f)
    set({ font: f })
  },

  // Animation speed
  animSpeed: savedAnimSpeed,
  setAnimSpeed: (s) => {
    localStorage.setItem('vault_anim_speed', s)
    applyAnimSpeed(s)
    set({ animSpeed: s })
  },

  // Custom vault name
  vaultName: savedVaultName,
  setVaultName: (n) => {
    const v = n.trim() || 'The Vault'
    localStorage.setItem('vault_name', v)
    set({ vaultName: v })
  },

  // Confetti on level-up / achievement
  // Video tiles play a short clip on hover (Settings → Performance)
  hoverPreviewsEnabled: localStorage.getItem('vault_hover_previews') !== 'false',
  setHoverPreviewsEnabled: (v) => {
    localStorage.setItem('vault_hover_previews', String(v))
    set({ hoverPreviewsEnabled: v })
  },

  confettiEnabled: savedConfetti,
  setConfettiEnabled: (v) => {
    localStorage.setItem('vault_confetti', String(v))
    set({ confettiEnabled: v })
  },

  // Session border glow color
  sessionGlowColor: savedSessionGlow,
  setSessionGlowColor: (c) => {
    localStorage.setItem('vault_session_glow', c)
    applySessionGlow(c)
    set({ sessionGlowColor: c })
  },

  // Glass theme background — true = user has a custom image stored in IDB
  glassBackground: localStorage.getItem('vault_glass_bg') === '1',
  glassBackgroundUrl: null,
  setGlassBackground: async (dataUrl) => {
    if (dataUrl) {
      // Paint immediately so the selection is visible even if persistence is
      // slow or unavailable in the current browser/WebView profile.
      set({ glassBackground: true })
      applyGlassBackground(dataUrl).then(url => { if (url) set({ glassBackgroundUrl: url }) })
      try {
        await idbPut('glass_bg', dataUrl)
        localStorage.setItem('vault_glass_bg', '1')
        try { localStorage.removeItem('vault_glass_bg_data') } catch {}
      } catch (e) {
        // Keep a best-effort fallback for runtimes where IndexedDB is blocked.
        // Large images may exceed localStorage; the current-session backdrop
        // still remains visible in that case and the warning is diagnostic.
        try {
          localStorage.setItem('vault_glass_bg_data', dataUrl)
          localStorage.setItem('vault_glass_bg', '1')
        } catch {}
        console.warn('Could not persist Glass background image', e)
      }
    } else {
      await idbDelete('glass_bg')
      localStorage.removeItem('vault_glass_bg')
      try { localStorage.removeItem('vault_glass_bg_data') } catch {}
      applyGlassBackground('')
      set({ glassBackground: false, glassBackgroundUrl: null })
    }
  },

  // Global avatar cache-bust counter — increment after any avatar change
  avatarBust: 1,
  bumpAvatarBust: () => set(s => ({ avatarBust: s.avatarBust + 1 })),

  // Playlist fullscreen — hides the sidebar in Layout
  multiPanelFullscreen: false,
  setMultiPanelFullscreen: (v) => set({ multiPanelFullscreen: v }),
  // Arena: hide the Vault's main menu while on the Arena page, for a bigger board.
  arenaFocus: (() => { try { return localStorage.getItem('vault_arena_focus') === 'on' } catch { return false } })(),
  setArenaFocus: (v) => { try { localStorage.setItem('vault_arena_focus', v ? 'on' : 'off') } catch { /* private */ } set({ arenaFocus: !!v }) },

  // ── Companion (Erika AI) ─────────────────────────────────────────────────────
  companion: {
    open:    false,
    hidden:  false,
    enabled: false,
    config:  null,
    groupId: null,   // open group chat id; null = 1-on-1 DM mode
  },
  setCompanionOpen:    (v) => set(s => ({ companion: { ...s.companion, open: v } })),
  setCompanionHidden:  (v) => set(s => ({ companion: { ...s.companion, hidden: v } })),
  setCompanionGroup:   (v) => set(s => ({ companion: { ...s.companion, groupId: v } })),
  setCompanionEnabled: (v) => set(s => ({ companion: { ...s.companion, enabled: v } })),
  setCompanionConfig:  (v) => set(s => ({ companion: { ...s.companion, config: v, enabled: v?.enabled ?? false } })),

  // ── Goon session mode ────────────────────────────────────────────────────────
  // sessionActive + sessionStartAt are persisted so a browser switch or refresh
  // doesn't kill an in-progress session.
  sessionActive:  sessionBoot.sessionActive,
  sessionStartAt: sessionBoot.sessionStartAt,
  // A session the app was still "in" when it last closed. Null in the normal
  // case; set on boot when the heartbeat went cold. See readSessionBoot.
  staleSession:   sessionBoot.staleSession,
  // Accumulated ms across all past sessions (persisted in localStorage)
  sessionTotalMs: parseInt(localStorage.getItem('vault_session_total_ms') || '0', 10),
  // Whether to show the neon border during a session
  showGoonBorder: localStorage.getItem('vault_goon_border') !== 'false',

  // ── End-of-session behaviour ────────────────────────────────────────────────
  // Ending a session counts a climax against everything on screen. That is the
  // right default — it's why the button exists, and on a playlist wall it
  // saves marking every file by hand — but not every session ends that way, and
  // a counter that can only ever be too high is a counter you stop trusting.
  //   always → count it, no questions (previous behaviour, still the default)
  //   ask    → prompt on every finish
  //   never  → log the time, never the climax; mark them by hand instead
  sessionEndClimax: localStorage.getItem('vault_session_end_climax') || 'always',
  setSessionEndClimax: (v) => {
    localStorage.setItem('vault_session_end_climax', v)
    set({ sessionEndClimax: v })
  },

  // Drives the "did you finish?" prompt under the `ask` setting. The resolver
  // itself lives in lib/session.js — the store only carries the open flag.
  climaxPromptOpen: false,
  setClimaxPromptOpen: (v) => set({ climaxPromptOpen: v }),

  startSession: () => {
    const now = Date.now()
    localStorage.setItem('vault_session_active',   'true')
    localStorage.setItem('vault_session_start_at', String(now))
    localStorage.setItem('vault_session_last_seen', String(now))
    set({ sessionActive: true, sessionStartAt: now })
  },

  // Heartbeat — proof the app is still running. Driven by lib/session.js.
  touchSession: () => {
    if (!get().sessionActive) return
    localStorage.setItem('vault_session_last_seen', String(Date.now()))
  },

  endSession: () => {
    const s = get()
    if (!s.sessionActive) return
    const elapsed = s.sessionStartAt ? Date.now() - s.sessionStartAt : 0
    const newTotal = s.sessionTotalMs + elapsed
    localStorage.setItem('vault_session_total_ms', String(newTotal))
    localStorage.removeItem('vault_session_active')
    localStorage.removeItem('vault_session_start_at')
    localStorage.removeItem('vault_session_last_seen')
    set({ sessionActive: false, sessionStartAt: null, sessionTotalMs: newTotal })
    return elapsed
  },

  // Dismiss the recovered session — whether it was logged or thrown away, the
  // persisted keys go with it so it can never be offered twice.
  // `keptMs` is folded into the lifetime total only when the session was kept.
  clearStaleSession: (keptMs = 0) => {
    localStorage.removeItem('vault_session_active')
    localStorage.removeItem('vault_session_start_at')
    localStorage.removeItem('vault_session_last_seen')
    const patch = { staleSession: null }
    if (keptMs > 0) {
      const newTotal = get().sessionTotalMs + keptMs
      localStorage.setItem('vault_session_total_ms', String(newTotal))
      patch.sessionTotalMs = newTotal
    }
    set(patch)
  },

  setShowGoonBorder: (v) => {
    localStorage.setItem('vault_goon_border', String(v))
    set({ showGoonBorder: v })
  },

  // ── Global hotkeys ──────────────────────────────────────────────────────────
  // { actionId: binding }. Missing keys fall back to the action's default, so a
  // new action added to HOTKEY_ACTIONS works without migrating stored settings.
  hotkeys: _readHotkeys(),

  setHotkey: (actionId, binding) => {
    const next = { ...get().hotkeys, [actionId]: binding || '' }
    try { localStorage.setItem('vault_hotkeys', JSON.stringify(next)) } catch {}
    set({ hotkeys: next })
  },
  // Several bindings at once — used by the arrow-key presets, which have to
  // move four rows together or leave the keyboard in a half-swapped state.
  setHotkeys: (patch) => {
    const next = { ...get().hotkeys, ...patch }
    try { localStorage.setItem('vault_hotkeys', JSON.stringify(next)) } catch {}
    set({ hotkeys: next })
  },
  resetHotkeys: () => {
    try { localStorage.removeItem('vault_hotkeys') } catch {}
    set({ hotkeys: { ...HOTKEY_DEFAULTS } })
  },

  // How far a seek key moves, in seconds. Lives beside the bindings because it
  // is the other half of the same question — which key, and how far.
  hotkeySettings: _readHotkeySettings(),
  setHotkeySetting: (key, value) => {
    const next = { ...get().hotkeySettings, [key]: value }
    try { localStorage.setItem('vault_hotkey_settings', JSON.stringify(next)) } catch {}
    set({ hotkeySettings: next })
  },

  // ── Persistent UI preferences ─────────────────────────────────────────────
  // Thumb sizes per view — survive navigation
  thumbSizeGalleries: parseInt(localStorage.getItem('vault_thumb_galleries') || '180', 10),
  thumbSizeImages:    parseInt(localStorage.getItem('vault_thumb_images')    || '150', 10),
  thumbSizeVideos:    parseInt(localStorage.getItem('vault_thumb_videos')    || '150', 10),
  thumbSizeCreators:  parseInt(localStorage.getItem('vault_thumb_creators')  || '345', 10),

  setThumbSizeGalleries: (v) => { localStorage.setItem('vault_thumb_galleries', String(v)); set({ thumbSizeGalleries: v }) },
  setThumbSizeImages:    (v) => { localStorage.setItem('vault_thumb_images',    String(v)); set({ thumbSizeImages: v }) },
  setThumbSizeVideos:    (v) => { localStorage.setItem('vault_thumb_videos',    String(v)); set({ thumbSizeVideos: v }) },
  setThumbSizeCreators:  (v) => { localStorage.setItem('vault_thumb_creators',  String(v)); set({ thumbSizeCreators: v }) },

  // ── UI language (i18n) — English default, persisted across launches ─────────
  locale: localStorage.getItem('vault_locale') || 'en',
  setLocale: (v) => { localStorage.setItem('vault_locale', v); set({ locale: v }) },
}))
