import axios from 'axios'
import { openRecoverablePack } from './packPurchase.js'
import queryClient from './queryClient.js'
import { xpEvents } from './xpEvents.js'
import { useVaultStore } from '../store/vault.js'
import { refreshAfterMutation } from '../../../shared/queryRefresh.mjs'
import { releaseNativeMediaBeforeDiskMutation } from './nativeVideo.js'

const api = axios.create({ baseURL: '/api', timeout: 30000 })

export const themePacksApi = {
  list: () => api.get('/theme-packs'),
  get: id => api.get(`/theme-packs/${encodeURIComponent(id)}`),
  import: file => {
    const data = new FormData()
    data.append('file', file)
    return api.post('/theme-packs/import', data, { timeout: 120000 })
  },
  remove: id => api.delete(`/theme-packs/${encodeURIComponent(id)}`),
}

// A preview or viewer can still have an open media handle when a disk
// mutation is clicked. Release every browser media pipeline before the
// request; the backend also retries briefly for the handle-close race.
async function releaseMediaBeforeDiskMutation() {
  if (typeof document === 'undefined') return
  const videos = [...document.querySelectorAll('video')].map(video => ({
    video, src: video.getAttribute('src'), time: video.currentTime,
  }))
  const restoreBrowser = (shouldRestore = () => true) => videos.forEach(({ video, src, time }) => {
    if (!src || !shouldRestore(src) || !video.isConnected || video.getAttribute('src')) return
    video.addEventListener('loadedmetadata', () => {
      if (video.getAttribute('src') === src) video.currentTime = time
    }, { once: true })
    video.setAttribute('src', src)
    video.load()
  })
  videos.forEach(({ video }) => {
    video.pause()
    video.removeAttribute('src')
    video.load()
  })
  try {
    const restoreNative = await releaseNativeMediaBeforeDiskMutation()
    return shouldRestore => { restoreBrowser(shouldRestore); restoreNative?.(shouldRestore) }
  } catch (error) {
    restoreBrowser()
    throw error
  }
}

async function withReleasedMedia(request) {
  const restore = await releaseMediaBeforeDiskMutation()
  try {
    const response = await request()
    if (response.data?.failed?.length) {
      const failed = new Set(response.data.failed.map(item => String(item.id)))
      restore?.(src => failed.has(src?.match(/\/api\/images\/(\d+)\/file(?:\?|$)/)?.[1]))
    }
    return response
  }
  catch (error) { restore?.(); throw error }
}

// Keep destructive-action toasts useful without making every caller know the
// backend's error envelope. Structured disk errors include a short reason;
// ordinary API errors still fall back to their response detail or message.
export function apiErrorMessage(error, fallback = 'Request failed') {
  const detail = error?.response?.data?.detail
  if (Array.isArray(detail)) {
    const messages = detail
      .map(item => {
        if (typeof item === 'string') return item
        if (!item || typeof item !== 'object') return ''
        return item.msg || item.message || item.detail || item.code || ''
      })
      .filter(Boolean)
      .map(String)
    if (messages.length) return messages.join(' · ')
  }
  if (detail && typeof detail === 'object') {
    if (detail.message) return String(detail.message)
    if (detail.msg) return String(detail.msg)
    if (detail.code) return String(detail.code).replaceAll('_', ' ')
  }
  if (typeof detail === 'string' && detail.trim()) return detail
  if (error?.message && !String(error.message).toLowerCase().includes('network error')) {
    return String(error.message)
  }
  return fallback
}

// Live XP + Credits feedback — fires on every API response that carries XP data.
// Patterns supported:
//   d.total_xp + d.level_up  → XPEventOut at top level
//   d.xp_event               → spin / login (nested under "xp_event")
//   d.xp                     → cum, rate, tag (nested under "xp")
//   d.xp_earned              → sessions list (legacy, amount only)
api.interceptors.response.use(res => {
  try {
    const d = res.data
    if (res.config?.method === 'post' && /^\/scanner\/ai-tag(?:-resume)?$/.test(res.config.url) && d?.job_id) {
      queryClient.setQueryData(['ai-tag-status'], old => old?.running && old.job_id !== d.job_id ? old : d)
    }
    if (!d || typeof d !== 'object') return res

    const xpEvt = (d.total_xp !== undefined && d.level_up !== undefined) ? d
                : (d.xp_event?.total_xp !== undefined)                    ? d.xp_event
                : (d.xp?.total_xp !== undefined)                          ? d.xp
                : null

    if (xpEvt) {
      // Instant cache write — no network round-trip needed
      queryClient.setQueryData(['profile'], old =>
        old ? { ...old, total_xp: xpEvt.total_xp, level: xpEvt.level,
                level_title: xpEvt.title || old.level_title } : old
      )
      // XP toast
      if (xpEvt.amount > 0) {
        const mult = xpEvt.multiplier > 1 ? ` ×${xpEvt.multiplier.toFixed(1)}` : ''
        useVaultStore.getState().addXpToast(`+${xpEvt.amount} XP${mult}`)
      }
      // Credits toast (only when credits were awarded alongside XP)
      if (xpEvt.credits_earned > 0) {
        useVaultStore.getState().addCreditToast(`+${xpEvt.credits_earned} Credits`)
      }
      // Pack reward banner (daily/weekly completion bonus)
      if (xpEvt.packs_awarded) {
        const { type, quantity } = xpEvt.packs_awarded
        useVaultStore.getState().addPackToast(type, quantity)
      }
      // Level-up overlay
      if (xpEvt.level_up) xpEvents.emit({ xpEvt })

    } else if (d.xp_earned !== undefined) {
      queryClient.setQueryData(['profile'], old =>
        old ? { ...old, total_xp: (old.total_xp || 0) + d.xp_earned } : old
      )
      queryClient.invalidateQueries({ queryKey: ['profile'] })
    }

    // Standalone credits (pack open, shard exchange, etc.)
    if (!xpEvt && d.credits_earned !== undefined && d.credits_earned > 0) {
      useVaultStore.getState().addCreditToast(`+${d.credits_earned} Credits`)
      queryClient.invalidateQueries({ queryKey: ['profile'] })
    }
  } catch (_) {}
  return res
})

// Successful writes refresh their dependent screens even when the caller only
// updates its own list. Cache refresh errors must not turn a committed purchase
// or disk operation into a failed mutation.
api.interceptors.response.use(res => {
  void refreshAfterMutation(queryClient, res.config, res.data).catch(() => {})
  return res
})

// ── Galleries ─────────────────────────────────────────────────────────────────
export const galleriesApi = {
  list:          (params)          => api.get('/galleries/', { params }),
  get:           (id)              => api.get(`/galleries/${id}`),
  create:        (d)               => api.post('/galleries/', d),
  update:        (id, d)           => api.patch(`/galleries/${id}`, d),
  delete:        async (id, delete_files) => {
    const request = () => api.delete(`/galleries/${id}`, { params: { delete_files } })
    return delete_files ? withReleasedMedia(request) : request()
  },
  recent:        (n = 8)           => api.get('/galleries/recent', { params: { limit: n } }),
  random:        ()                => api.get('/galleries/random'),
  hof:           (n = 10, offset = 0, period = 'all', ago = 0) => api.get('/galleries/hall-of-fame', { params: { limit: n, offset, period, ago } }),
  galleryHof:    (n = 5, offset = 0, period = 'all', ago = 0)  => api.get('/galleries/gallery-hof', { params: { limit: n, offset, period, ago } }),
  stats:         ()                => api.get('/galleries/stats'),
  periods:       (params)          => api.get('/galleries/periods', { params }),
  images:        (id, params)      => api.get(`/galleries/${id}/images`, { params }),
  pickerMedia:   (id, params)      => api.get(`/galleries/${id}/picker-media`, { params }),
  // Many galleries in one round trip — used when queueing into Playlists.
  bulkImages:    (galleryIds)      => api.post('/galleries/bulk-images', { gallery_ids: galleryIds }),
  cum:           (id)              => api.post(`/galleries/${id}/cum`),
  addCreator:    (id, creatorId)   => api.post(`/galleries/${id}/creators/${creatorId}`),
  removeCreator: (id, creatorId)   => api.delete(`/galleries/${id}/creators/${creatorId}`),
  bulkAssign:    (galleryIds, creatorId) => api.post('/galleries/bulk-assign', { gallery_ids: galleryIds, creator_id: creatorId }),
  // Strip every creator from the selected galleries in one request.
  bulkClearCreators: (galleryIds) => api.post('/galleries/bulk-clear-creators', { gallery_ids: galleryIds }),
  setCover:      (galleryId, imageId)   => api.post(`/galleries/${galleryId}/set-cover/${imageId}`),
  randomPicks:   (n = 8)           => api.get('/galleries/', { params: { sort_by: 'random', limit: n } }),
  view:          (id)              => api.post(`/galleries/${id}/view`),
  rate:          (id, rating)     => api.post(`/galleries/${id}/rate`, null, { params: { rating } }),
  similar:       (id, limit = 6)  => api.get(`/galleries/${id}/similar`, { params: { limit } }),
  // Rarity-weighted match used by the end-of-slideshow "More like this" tile.
  moreLikeThis:  (id, limit = 3)  => api.get(`/galleries/${id}/more-like-this`, { params: { limit } }),
  detailStats:   (id)             => api.get(`/galleries/${id}/stats`),
  // Direct children only — the panel expands one level at a time.
  subgalleries:  (id)             => api.get(`/galleries/${id}/subgalleries`),
  merge:         (targetId, body) => api.post(`/galleries/${targetId}/merge`, body),
  renameFolder:  async (id, folderName) => {
    return withReleasedMedia(() => api.post(`/galleries/${id}/rename-folder`, { folder_name: folderName }))
  },
  bulkAddTags:    (galleryIds, tags) => api.post('/galleries/bulk-tags', { gallery_ids: galleryIds, tags }),
  extract:       (id, imageIds, folderName) => api.post(`/galleries/${id}/extract`, { image_ids: imageIds, new_folder_name: folderName }),
  randomMix:     (d)              => api.post('/galleries/random-mix', d),
  createMix:     (d)              => api.post('/galleries/mix', d),
  addMixImages:  (id, imageIds)   => api.post(`/galleries/${id}/mix-images`, { image_ids: imageIds }),
  pickFolder:    ()               => api.post('/galleries/pick-folder'),
  exportZip:     (galleryIds, outputPath) => api.post('/galleries/export-zip', { gallery_ids: galleryIds, output_path: outputPath }, { timeout: 300000 }),
}

// ── Relocate ──────────────────────────────────────────────────────────────────
// Physically moves folders and files on the drive. `suggest` and `plan` are
// read-only — nothing touches the disk until moveGalleries / moveImages.
export const relocateApi = {
  directories:   async (path = '') => {
    const response = await api.get('/relocate/directories', { params: { path } })
    if (typeof response.data?.path !== 'string' || !Array.isArray(response.data?.folders)) {
      throw new Error('Folder browser is unavailable. Restart The Vault and try again.')
    }
    return response
  },
  suggest:       (galleryIds)     => api.post('/relocate/suggest', { gallery_ids: galleryIds }),
  plan:          (galleryIds, destRoot) =>
                    api.post('/relocate/plan', { gallery_ids: galleryIds, dest_root: destRoot }),
  moveGalleries: (galleryIds, destRoot, strategy) =>
                    api.post('/relocate/galleries',
                             { gallery_ids: galleryIds, dest_root: destRoot, strategy },
                             { timeout: 1800000 }),
  moveImages:    (imageIds, targetGalleryId) =>
                    api.post('/relocate/images',
                             { image_ids: imageIds, target_gallery_id: targetGalleryId },
                             { timeout: 600000 }),
}

// ── Creators ──────────────────────────────────────────────────────────────────
export const creatorsApi = {
  list:              (params) => api.get('/creators/', { params }),
  get:               (id)     => api.get(`/creators/${id}`),
  create:            (d)      => api.post('/creators/', d),
  update:            (id, d)  => api.patch(`/creators/${id}`, d),
  delete:            (id)     => api.delete(`/creators/${id}`),
  favorites:         ()       => api.get('/creators/favorites'),
  franchises:        ()       => api.get('/creators/franchises'),
  countries:         ()       => api.get('/creators/countries'),
  bulkUpdate:        (ids, patch) => api.post('/creators/bulk-update', { ids, ...patch }),
  bulkDelete:        (ids)    => api.post('/creators/bulk-delete', { ids }),
  hof:             (n = 5, offset = 0, period = 'all', ago = 0) => api.get('/creators/hall-of-fame', { params: { limit: n, offset, period, ago } }),
  distribution:      ()      => api.get('/creators/distribution'),
  // Full ranked list behind each Stats chart (metric: time_spent|sessions|edges|cum|views)
  leaderboard:       (metric, limit = 30, offset = 0) =>
    api.get('/creators/leaderboard', { params: { metric, limit, offset } }),
  topImages:         (id, n)  => api.get(`/creators/${id}/top-images`, { params: { limit: n } }),
  stats:             (id)     => api.get(`/creators/${id}/stats`),
  collage:           (id, n = 30) => api.get(`/creators/${id}/collage`, { params: { limit: n } }),
  hofReport:         (id, period = 'all', ago = 0) => api.get(`/creators/${id}/hof-report`, { params: { period, ago } }),
  setAvatarRandom:   (id, excludePath) => api.post(`/creators/${id}/set-avatar-random`, excludePath ? { exclude_path: excludePath } : {}),
  setBannerRandom:   (id, excludeId)   => api.post(`/creators/${id}/set-banner-random`,  excludeId   ? { exclude_id:   excludeId   } : {}),
  uploadBanner:      (id, file) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/creators/${id}/banner-upload`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  uploadAvatar:      (id, file) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/creators/${id}/avatar-upload`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  setAvatarFromImage:(id, imageId) => api.post(`/creators/${id}/set-avatar-image/${imageId}`),
  setAvatarFromVideo:(id, imageId, timestamp, clip = false) =>
    api.post(`/creators/${id}/avatar-from-video/${imageId}`, { timestamp, clip }, { timeout: 120000 }),
  setBannerFromVideo:(id, imageId, timestamp, clip = false) =>
    api.post(`/creators/${id}/banner-from-video/${imageId}`, { timestamp, clip }, { timeout: 120000 }),
  setBannerFromImage:(id, imageId) => api.post(`/creators/${id}/set-banner-image/${imageId}`),
  setAvatarFromUrl:  (id, url)     => api.post(`/creators/${id}/avatar-from-url`, { url }),
  randomPicks:       (n = 8) => api.get('/creators/', { params: { sort_by: 'random', limit: n } }),
  byCountry:         ()      => api.get('/creators/by-country'),
  topByValue:        (n = 5) => api.get('/creators/top-by-value', { params: { limit: n } }),
  anilistSearch:     (q)     => api.get('/creators/anilist-search', { params: { q, limit: 8 } }),
  anilistCharacter:  (id)     => api.get(`/creators/anilist-character/${id}`),
  characterSearch:   (q)      => api.get('/creators/character-search', { params: { q, limit: 10 } }),
  characterDetail:   (provider, externalId) => api.get('/creators/character-detail', { params: { provider, external_id: externalId } }),
  assignFolder:      (id, folderPath) => api.post(`/creators/${id}/assign-folder`, { folder_path: folderPath }),
  syncSourceFolders: ()              => api.post('/creators/sync-source-folders'),
  giftHeart:         (id)            => api.post(`/creators/${id}/gift-heart`),
  avatarUrl:         (id) => `/api/creators/${id}/avatar`,
  avatarThumbUrl:    (id, size = 480) => `/api/creators/${id}/avatar-thumb?size=${size}`,
  // Showcase — 5 card display slots on the profile
  showcase:          (id)               => api.get(`/creators/${id}/showcase`),
  showcaseEligible:  (id, slot)         => api.get(`/creators/${id}/showcase/eligible`, { params: { slot } }),
  showcaseSet:       (id, slot, invId)  => api.put(`/creators/${id}/showcase/${slot}`, { inventory_id: invId }),
  showcaseClear:     (id, slot)         => api.delete(`/creators/${id}/showcase/${slot}`),
  // Creator tags (hand-set) and connections (links + shared galleries)
  tagOptions:        ()                 => api.get('/creators/tag-options'),
  setTags:           (id, tags)         => api.put(`/creators/${id}/tags`, { tags }),
  tagSuggestions:    (id)               => api.get(`/creators/${id}/tag-suggestions`),
  connections:       (id)               => api.get(`/creators/${id}/connections`),
  addLink:           (id, otherId, kind, note) => api.post(`/creators/${id}/links`, { other_id: otherId, kind, note }),
  deleteLink:        (linkId)           => api.delete(`/creators/links/${linkId}`),
}

// ── Images ────────────────────────────────────────────────────────────────────
export const imagesApi = {
  videoMetadata: (id) => api.get(`/images/${id}/video-metadata`),
  list:          (params)  => api.get('/images/', { params }),
  periods:       (params)  => api.get('/images/periods', { params }),
  get:           (id)      => api.get(`/images/${id}`),
  update:        (id, d)   => api.patch(`/images/${id}`, d),
  delete:        async (id, keepFile = false) => {
    const request = () => api.delete(`/images/${id}`, { params: { keep_file: keepFile } })
    return keepFile ? request() : withReleasedMedia(request)
  },
  bulkDelete:    async (ids, keepFile = false) => {
    const request = () => api.post('/images/bulk-delete', { ids }, { params: { keep_file: keepFile } })
    return keepFile ? request() : withReleasedMedia(request)
  },
  view:          (id)      => api.post(`/images/${id}/view`),
  logDuration:   (id, s)  => api.post(`/images/${id}/duration`, { seconds: s }),
  stats:         (id)      => api.get(`/images/${id}/stats`),
  cum:           (id, d)   => api.post(`/images/${id}/cum`, d),
  // One edge event, credited to every image that was on screen at the time.
  logEdge:       (imageIds) => api.post('/images/edge', { image_ids: imageIds }),
  addTag:        (id, tag) => api.post(`/images/${id}/tags/${tag}`),
  removeTag:     (id, tag) => api.delete(`/images/${id}/tags/${tag}`),
  random:        (tag)     => api.get('/images/random/pick', { params: { tag } }),
  randomPicks:   (n = 8)   => api.get('/images/', { params: { sort_by: 'random', limit: n, is_video: false } }),
  randomVideos:  (n = 8)   => api.get('/images/', { params: { sort_by: 'random', limit: n, is_video: true } }),
  // No `transfer` here on purpose: moving a file between galleries goes through
  // relocateApi.moveImages, which moves it on disk. Reassigning gallery_id alone
  // left the file where it was and the next scan wiped its history.
  focalPoint:         (id, x, y) => api.patch(`/images/${id}/focal-point`, { focal_x: x, focal_y: y }),
  addCreator:         (id, creatorId) => api.post(`/images/${id}/creators/${creatorId}`),
  removeCreator:      (id, creatorId) => api.delete(`/images/${id}/creators/${creatorId}`),
  clearCreators:      (id)            => api.delete(`/images/${id}/creators`),
  bulkClearCreators:  (imageIds)      => api.post('/images/bulk-clear-creators', { image_ids: imageIds }),
  // One round-trip for a whole selection — the per-file loop it replaces is why
  // assigning across many files used to sit there spinning.
  bulkAddCreator:     (imageIds, creatorId) =>
    api.post('/images/bulk-assign-creator', { image_ids: imageIds, creator_id: creatorId }),
  linkFunscript:      (id, content)   => api.post(`/images/${id}/funscript`, { content }),
  unlinkFunscript:    (id, deleteFile = false) => api.delete(`/images/${id}/funscript`, { params: { delete_file: deleteFile } }),
  getFunscript:       (id)            => api.get(`/images/${id}/funscript`),
  // Every script the video can play: active link, variants beside it, and
  // library scripts assigned to it.
  listFunscripts:     (id)            => api.get(`/images/${id}/funscripts`),
  setActiveFunscript: (id, body)      => api.put(`/images/${id}/funscript/active`, body),
  setFunscriptOffset: (id, offsetMs)  => api.put(`/images/${id}/funscript/offset`, { offset_ms: offsetMs }),
}

// ── Sessions ──────────────────────────────────────────────────────────────────
export const sessionsApi = {
  log:   (d)  => api.post('/sessions/', d),
  list:  (p)  => api.get('/sessions/', { params: p }),
  stats: (params) => api.get('/sessions/stats', { params }),
  // Analytics keeps every longitudinal query behind one adapter so chart
  // components never need to know endpoint details.
  analytics: (params) => api.get('/sessions/analytics', { params }),
  wrapped:   (year)   => api.get('/sessions/analytics/wrapped', { params: { year } }),
  compare:   (ids)    => api.get('/sessions/analytics/compare', { params: { session_ids: ids } }),
  // Manual correction of the session record — duration, when it happened, who
  // it was. Sessions are logged automatically, so a crash or a forgotten stop
  // leaves rows only the user can put right.
  update:     (id, d) => api.patch(`/sessions/${id}`, d),
  updateGroup: (d) => api.patch('/sessions/group', d),
  delete:     (id)    => api.delete(`/sessions/${id}`),
  // A playlist session writes one row per creator — deleting what looks like
  // one entry has to take the whole group.
  bulkDelete: (ids)   => api.post('/sessions/bulk-delete', { ids }),
  // Long-range analysis: the six-year collecting story + the computed read.
  almanac: () => api.get('/sessions/almanac'),
}

// ── Gamification ──────────────────────────────────────────────────────────────
export const gamiApi = {
  profile:          ()  => api.get('/gamification/profile'),
  login:            ()  => api.post('/gamification/login'),
  spin:             ()  => api.post('/gamification/spin'),
  quests:           ()  => api.get('/gamification/quests'),
  achievements:     ()  => api.get('/gamification/achievements'),
  xpHistory:        ()  => api.get('/gamification/xp-history'),
  updateProfile:    (d) => api.patch('/gamification/profile', d),
  claimCompletionBonus: (type) => api.post('/gamification/claim-completion-bonus', { type }),
  uploadAvatar:     (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/gamification/profile/avatar', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  avatarUrl:        (bust) => `/api/gamification/profile/avatar?v=${bust}`,
}

// ── Scanner ───────────────────────────────────────────────────────────────────
export const feedApi = {
  list:      (params) => api.get('/feed/', { params }),
  generate:  ()       => api.post('/feed/generate'),
  like:      (id)     => api.post(`/feed/${id}/like`),
  comment:   (id, text) => api.post(`/feed/${id}/comment`, { text }),
  profile:   (id)     => api.get(`/feed/profile/${id}`),
  stories:   ()       => api.get('/feed/stories'),
  storySeen: (id)     => api.post(`/feed/stories/${id}/seen`),
  dmPings:   ()       => api.get('/feed/dm'),
  dmRead:    (id)     => api.post(`/feed/dm/${id}/read`),
  explore:   (seedImage, limit = 15) => api.get('/feed/explore', { params: { seed_image: seedImage || undefined, limit } }),
  exploreInteract: (imageId, strength = 1) => api.post('/feed/explore/interact', { image_id: imageId, strength }),
  search:     (q, seed, skip = 0, limit = 30) => api.get('/feed/search', { params: { q, seed: seed || undefined, skip, limit } }),
  searchSave: (imageId, tag) => api.post('/feed/search/save', { image_id: imageId, tag }),
}

export const scannerApi = {
  roots:           ()     => api.get('/scanner/roots'),
  addRoot:         (d)    => api.post('/scanner/roots', d),
  delRoot:         (id)   => api.delete(`/scanner/roots/${id}`),
  scan:            (id)   => api.post('/scanner/scan', null, { params: id ? { root_id: id } : {} }),
  scanFolder:      (path) => api.post('/scanner/scan-folder', { path }),
  status:          ()     => api.get('/scanner/status'),
  cancel:          ()     => api.post('/scanner/cancel'),
  log:             ()     => api.get('/scanner/log'),
  browseFolder:    ()     => api.get('/scanner/browse-folder'),
  regenThumbs:     (type = null) => api.post('/scanner/regen-thumbs', type ? { type } : {}),
  purgeThumbs:     (type = null) => api.post('/scanner/purge-thumbs', type ? { type } : {}),
  matchFunscripts: (path) => api.post('/scanner/match-funscripts', path ? { path } : {}),
  gpuStatus:       ()     => api.get('/scanner/gpu-status'),
  gpuDownload:     ()     => api.post('/scanner/gpu-download'),
  // Videos scanned before the duration probe existed have no length on record;
  // a rescan won't fix it because the scanner skips known files.
  backfillDurations:   () => api.post('/scanner/backfill-video-durations'),
  durationStatus:      () => api.get('/scanner/video-duration-status'),
  missingGalleries:    () => api.get('/scanner/missing-galleries'),
  reconcileGalleries:  () => api.post('/scanner/reconcile-galleries'),
  resolveMissingGalleries: () => api.post('/scanner/resolve-missing-galleries'),
  relinkGallery:       (id, folderPath) => api.post(`/scanner/missing-galleries/${id}/relink`, { folder_path: folderPath }),
  movedGalleryMatches: () => api.get('/scanner/missing-galleries/moved-matches', { timeout: 120000 }),
  repairMovedGalleries: () => api.post('/scanner/missing-galleries/repair-moved', null, { timeout: 1800000 }),
  removeMissingGallery:(id) => api.delete(`/scanner/missing-galleries/${id}`),
}

// ── Intake / Triage ───────────────────────────────────────────────────────────
export const intakeApi = {
  roots:      ()                 => api.get('/intake/roots'),
  addRoot:    (path, label)      => api.post('/intake/roots', { path, label }),
  delRoot:    (id)               => api.delete(`/intake/roots/${id}`),
  scan:       (rootId)           => api.post('/intake/scan', rootId ? { root_id: rootId } : {}),
  items:      (params = {})       => api.get('/intake/items', { params: { status: 'pending', ...params } }),
  folders:    (params = {})       => api.get('/intake/folders', { params: { status: 'pending', ...params } }),
  folderContents: (id, params = {}) => api.get(`/intake/folders/${id}`, { params }),
  commit:     (itemIds, target)  => api.post('/intake/commit', { item_ids: itemIds, target }),
  commitFolders: (folderIds, target) => api.post('/intake/commit-folders', { folder_ids: folderIds, target }),
  discard:    (itemIds, action = 'hide') => api.post('/intake/discard', { item_ids: itemIds, action }),
  discardFolders: (folderIds, action = 'hide') => api.post('/intake/discard-folders', { folder_ids: folderIds, action }),
  bulkDuplicates: (action, includeVisual = false, filters = {}) =>
    api.post('/intake/duplicates/bulk', { action, include_visual: includeVisual, ...filters }),
  fileUrl:    (id)               => `/api/intake/items/${id}/file`,
  status:     ()                 => api.get('/intake/status'),
  summary:    ()                 => api.get('/intake/summary'),
  archiveContents:  (id)         => api.get(`/intake/items/${id}/archive`),
  archivePreviewUrl: (id, name)  => `/api/intake/items/${id}/archive/preview?name=${encodeURIComponent(name)}`,
  getConfig:  ()                 => api.get('/intake/config'),
  setConfig:  (d)                => api.post('/intake/config', d),
}

// ── Playlists ─────────────────────────────────────────────────────────────────
export const playlistsApi = {
  list:        ()       => api.get('/playlists/'),
  create:      (d)      => api.post('/playlists/', d),
  get:         (id)     => api.get(`/playlists/${id}`),
  detail:      (id)     => api.get(`/playlists/${id}/detail`),
  delete:      (id)     => api.delete(`/playlists/${id}`),
  addImage:    (id, im) => api.post(`/playlists/${id}/images/${im}`),
  removeImage: (id, im) => api.delete(`/playlists/${id}/images/${im}`),
  randomMix:   (d)      => api.post('/playlists/random-mix', d),
}

// ── Panel playlists ──────────────────────────────────────────────────────────
// Separate from playlistsApi above, which serves the mobile app.
export const panelPlaylistsApi = {
  list:     ()        => api.get('/panel-playlists/'),
  get:      (id)      => api.get(`/panel-playlists/${id}`),
  create:   (d)       => api.post('/panel-playlists/', d),
  update:   (id, d)   => api.put(`/panel-playlists/${id}`, d),
  rename:   (id, nm)  => api.patch(`/panel-playlists/${id}`, { name: nm }),
  delete:   (id)      => api.delete(`/panel-playlists/${id}`),
  autosave: (d)       => api.put('/panel-playlists/autosave', d),
}

// ── Funscripts ───────────────────────────────────────────────────────────────
// Script collections are intentionally separate from media playlists. Keep all
// script mutations behind this adapter so the script-first page does not know
// the backend's persistence details (and so the independent player can evolve
// without turning this page into a video player).
export const funscriptsApi = {
  list:        (params = {}) => api.get('/funscripts', { params }),
  get:         (id) => api.get(`/funscripts/${id}`),
  thumbHeatmaps: (ids) => api.get('/funscripts/thumb-heatmaps', { params: { ids: ids.join(',') } }),
  payload:     (id) => api.get(`/funscripts/${id}/payload`),
  payloadUrl:  (url) => api.get(url),
  markPlayed:  (id) => api.post(`/funscripts/${id}/played`),
  analyze:     (params = {}) => api.post('/funscripts/analyze', params),
  update:      (id, data) => api.patch(`/funscripts/${id}`, data),
  favorite:    (id, favorite = true) => api.patch(`/funscripts/${id}`, { is_favorite: favorite }),
  addTag:      (id, tag) => api.post(`/funscripts/${id}/tags`, { name: tag }),
  removeTag:   (id, tagId) => api.delete(`/funscripts/${id}/tags/${encodeURIComponent(tagId)}`),
  suggestions: (id, q) => api.get(`/funscripts/${id}/suggestions`, { params: q ? { q } : {} }),
  linkVideo:   (id, imageId) => api.post(`/funscripts/${id}/link`, { image_id: imageId }),
  unlinkVideo: (id) => api.post(`/funscripts/${id}/unlink`),
  forget:      (id) => api.delete(`/funscripts/${id}`),
  playlists: {
    list:       () => api.get('/funscripts/playlists'),
    get:        (id) => api.get(`/funscripts/playlists/${id}`),
    create:     (data) => api.post('/funscripts/playlists', data),
    update:     (id, data) => api.patch(`/funscripts/playlists/${id}`, data),
    delete:     (id) => api.delete(`/funscripts/playlists/${id}`),
    addScript:  (playlistId, scriptId) => api.post(`/funscripts/playlists/${playlistId}/scripts`, { funscript_id: scriptId }),
    removeScript: (playlistId, scriptId) => api.delete(`/funscripts/playlists/${playlistId}/scripts/${scriptId}`),
    reorder:    (playlistId, scriptIds) => api.put(`/funscripts/playlists/${playlistId}/scripts/order`, { funscript_ids: scriptIds }),
  },
}

// ── Tags ──────────────────────────────────────────────────────────────────────
export const tagsApi = {
  list:       (cat) => api.get('/tags/', { params: cat ? { category: cat } : {} }),
  create:     (d)   => api.post('/tags/', d),
  categories: ()    => api.get('/tags/categories'),
  stats:      ()    => api.get('/tags/stats'),
  get:        (id)  => api.get(`/tags/${id}`),
  update:     (id, d) => api.patch(`/tags/${id}`, d),
  delete:     (id)  => api.delete(`/tags/${id}`),
  merge:           (sourceId, targetId) => api.post('/tags/merge', { source_id: sourceId, target_id: targetId }),
  recalculate:     ()                   => api.post('/tags/recalculate-counts'),
  images:          (id, params)        => api.get(`/tags/${id}/images`, { params }),
  categorySamples: ()                  => api.get('/tags/category-samples'),
  trending:        (limit = 8, days = 30) => api.get('/tags/trending', { params: { limit, days } }),
  coOccurring:     (limit = 10)           => api.get('/tags/co-occurring', { params: { limit }, timeout: 150000 }),
}

// ── AI Tag Vocabulary (allowlist) ────────────────────────────────────────────
export const tagVocabApi = {
  list:          (params)      => api.get('/tag-vocab/', { params }),
  summary:       (model)       => api.get('/tag-vocab/summary', { params: { model } }),
  update:        (id, d)       => api.patch(`/tag-vocab/${id}`, d),
  bulkUpdate:    (ids, enabled) => api.post('/tag-vocab/bulk', { ids, enabled }),
  resetDefaults: (model)       => api.post('/tag-vocab/reset-defaults', null, { params: { model } }),
}

// ── AI Tagger ─────────────────────────────────────────────────────────────────
export const taggerApi = {
  modelStatus:    ()      => api.get('/scanner/ai-tag-models'),
  downloadModels: (body)  => api.post('/scanner/ai-tag-download', body),
  start:          (body)  => api.post('/scanner/ai-tag', body),
  status:         (jobId) => api.get('/scanner/ai-tag-status', { params: jobId ? { job_id: jobId } : undefined }),
  cancel:         ()      => api.post('/scanner/ai-tag-cancel'),
  pause:          ()      => api.post('/scanner/ai-tag-pause'),
  resume:         (jobId) => api.post('/scanner/ai-tag-resume', jobId ? { job_id: jobId } : {}),
}

// ── Tag insights: roles, taste profile, rankings, picks, Tag Hall of Fame ─────
export const insightsApi = {
  roles:      ()                     => api.get('/insights/roles'),
  setRole:    (tagId, role)          => api.patch(`/insights/roles/${tagId}`, { role }),
  taste:      (limit = 20)           => api.get('/insights/taste', { params: { limit } }),
  top:        (limit = 8)            => api.get('/insights/top', { params: { limit } }),
  trending:   (limit = 8, days = 7)  => api.get('/insights/trending', { params: { limit, days } }),
  together:   (limit = 8)            => api.get('/insights/together', { params: { limit }, timeout: 150000 }),
  // Taste picks can take a while cold (tag scoring over the whole library).
  forYou:     (limit = 24, seed = 0, media = 'all') => api.get('/insights/for-you', { params: { limit, seed, media }, timeout: 120000 }),
  hiddenGems: (limit = 12)           => api.get('/insights/hidden-gems', { params: { limit }, timeout: 120000 }),
  similar:    (imageId, limit = 24)  => api.get(`/insights/similar/${imageId}`, { params: { limit } }),
  tagHof:     (tagId, period = 'all', limit = 15, ago = 0) => api.get(`/insights/tag-hof/${tagId}`, { params: { period, limit, ago } }),
  spiceOrder: (imageIds)             => api.post('/insights/spice-order', { image_ids: imageIds }),
  tagRanking: (period = 'all', ago = 0, limit = 30) => api.get('/insights/tag-ranking', { params: { period, ago, limit }, timeout: 120000 }),
  subscriptionPeriods: ()            => api.get('/insights/subscription-periods'),
  subscriptionPeriodHof: (year, month, period = 'all', ago = 0, limit = 30) =>
    api.get('/insights/subscription-period-hof', { params: { year, month, period, ago, limit }, timeout: 120000 }),
}

// ── Dashboard: layout, prefs and optional widgets ─────────────────────────────
export const dashboardApi = {
  layout:       ()        => api.get('/dashboard/layout'),
  saveLayout:   (layout)  => api.put('/dashboard/layout', { layout }),
  prefs:        ()        => api.get('/dashboard/prefs'),
  updatePrefs:  (data)    => api.patch('/dashboard/prefs', data),
  horoscope:    ()        => api.get('/dashboard/horoscope', { timeout: 150000 }),
  // Widget feeds by path, e.g. widget('on-this-day', { seed, limit }).
  widget:       (path, params = {}) => api.get(`/dashboard/${path}`, { params, timeout: 60000 }),
}

// ── TCG: Cards ────────────────────────────────────────────────────────────────
export const cardsApi = {
  inventory:           (params)   => api.get('/cards/inventory', { params }),
  setupStatus:         ()         => api.get('/cards/setup'),
  startV2:             ()         => api.post('/cards/setup'),
  publishFoundation:   ()         => api.post('/cards/setup/foundation', null, { timeout: 600000 }),
  refreshFoundation:   ()         => api.post('/cards/foundation/refresh'),
  wipeOwnedCards:     (confirmation) => api.post('/cards/owned/wipe', { confirmation }),
  // Only creators you actually own cards of — populates the collection filter.
  collectionCreators:  (params)   => api.get('/cards/creators', { params }),
  get:                 (id)       => api.get(`/cards/${id}`),
  openPack:            (data)     => api.post('/cards/packs/open', data),
  openPackFromInventory: (data)   => api.post('/cards/packs/open-from-inventory', data),
  dismantle:           (invId)    => api.post(`/cards/${invId}/dismantle`),
  dismantleBatch:      (ids)      => api.post('/cards/forge/dismantle-batch', { inventory_ids: ids }),
  applyCatalyst:       (invId)    => api.post(`/cards/${invId}/apply-catalyst`),
  craftPrestige:       (invId)    => api.post(`/cards/${invId}/craft-prestige`),
  feedDuplicate:       (invId)    => api.post(`/cards/${invId}/feed-duplicate`),
  feedCards:           (invId, sourceIds) => api.post(`/cards/${invId}/feed-cards`, { source_ids: sourceIds }),
  evolveCxp:           (invId)    => api.post(`/cards/${invId}/evolve-cxp`),
  getFuseable:         (invId)    => api.get(`/cards/${invId}/fuseable`),
  fuseAll:             (invId)    => api.post(`/cards/${invId}/fuse-all`),
  dismantleDuplicates: ()         => api.post('/cards/forge/dismantle-duplicates'),
  materials:           ()         => api.get('/cards/forge/materials'),
  craftCatalyst:       ()         => api.post('/cards/forge/craft-catalyst'),
  shardsToCredits:     (amount)   => api.post('/cards/forge/shards-to-credits', null, { params: { amount } }),
  rarityDistribution:  ()         => api.get('/cards/rarity-distribution'),
  recomputeRarity:     ()         => api.post('/cards/recompute-rarity'),
  variantPairs:        ()         => api.get('/cards/forge/variant-pairs'),
  forgeVariant:        (creator_id, character_id) => api.post('/cards/forge/craft-variant', { creator_id, character_id }),
}

// -- TCG V2 release-aware collection -----------------------------------------
export const tcgV2Api = {
  bootstrap:            ()              => api.post('/tcg-v2/bootstrap'),
  summary:              ()              => api.get('/tcg-v2/summary'),
  settings:             ()              => api.get('/tcg-v2/settings'),
  updateSettings:       (data)          => api.patch('/tcg-v2/settings', data),
  cardDetail:           (id)            => api.get(`/tcg-v2/cards/${id}`),
  catalog:              (params)        => api.get('/tcg-v2/catalog', { params }),
  catalogFilterOptions: ()              => api.get('/tcg-v2/catalog/filter-options'),
  setFavorite:          (id, favorite)  => api.put(`/tcg-v2/cards/${id}/favorite`, { favorite }),
  classifyCard:         (id, data)      => api.put(`/tcg-v2/cards/${id}/classification`, data),
  updatePresentation:   (id, data)      => api.put(`/tcg-v2/cards/${id}/presentation`, data),
  dismantleDuplicate:   (id)            => api.post(`/tcg-v2/cards/${id}/dismantle-duplicate`),
  releases:             ()              => api.get('/tcg-v2/releases'),
  sets:                 ()              => api.get('/tcg-v2/sets'),
  generateRelease:      (data)          => api.post('/tcg-v2/releases/generate', data),
  processDueReleases:   ()              => api.post('/tcg-v2/releases/process-due'),
  release:              (id)            => api.get(`/tcg-v2/releases/${id}`),
  publishRelease:       (id)            => api.post(`/tcg-v2/releases/${id}/publish`),
  checklist:            (params)        => api.get('/tcg-v2/checklist', { params }),
  packs:                ()              => api.get('/tcg-v2/packs'),
  simulatePack:         (data)          => api.post('/tcg-v2/packs/simulate', data),
  openPack:             (id, data = {}) => openRecoverablePack(
    (productId, request) => api.post(`/tcg-v2/packs/${productId}/open`, request, { timeout: 300000 }), id, data,
  ),
  collections:          ()              => api.get('/tcg-v2/collections'),
  binderSession:        (id)            => api.post(`/tcg-v2/binders/${id}/session`),
  binders:              ()              => api.get('/tcg-v2/binders'),
  createBinder:         (data)          => api.post('/tcg-v2/binders', data),
  binder:               (id)            => api.get(`/tcg-v2/binders/${id}`),
  updateBinder:          (id, data)      => api.put(`/tcg-v2/binders/${id}`, data),
  setBinderSlot:        (id, data)      => api.put(`/tcg-v2/binders/${id}/slot`, data),
  addBinderCards:       (id, cardIds)   => api.put(`/tcg-v2/binders/${id}/cards`, { card_ids: cardIds }),
  featured:             ()              => api.get('/tcg-v2/featured'),
  starters:             ()              => api.get('/tcg-v2/starters'),
  starterCandidates:    ()              => api.get('/tcg-v2/starters/candidates'),
  setStarters:          (creatorIds)    => api.put('/tcg-v2/starters', { creator_ids: creatorIds }),
  buyStarter:           (creatorId, requestId) => api.post(`/tcg-v2/starters/${creatorId}/purchase`, { request_id: requestId }, { timeout: 300000 }),
  workshop:             ()              => api.get('/tcg-v2/workshop'),
  unlockWorkshopItem:   (id)            => api.post(`/tcg-v2/workshop/${id}/unlock`),
}

export const tcgRoomModuleApi = {
  status:    ()        => api.get('/tcg-room/module/status'),
  download:  ()        => api.post('/tcg-room/module/download'),
  cancel:    ()        => api.post('/tcg-room/module/cancel'),
  verify:    (version) => api.post('/tcg-room/module/verify', { version }),
  repair:    (version) => api.post('/tcg-room/module/repair', { version }),
  update:    ()        => api.post('/tcg-room/module/update'),
  uninstall: (version) => api.post('/tcg-room/module/uninstall', { version }),
}

export const tcgRoomApi = {
  bootstrap:       ()                  => api.get('/tcg-room/bootstrap'),
  layout:          ()                  => api.get('/tcg-room/layout'),
  saveLayout:      (data)              => api.put('/tcg-room/layout', data),
  undoLayout:      (expected_revision) => api.post('/tcg-room/layout/undo', { expected_revision }),
  redoLayout:      (expected_revision) => api.post('/tcg-room/layout/redo', { expected_revision }),
  copies:          (params = {})       => api.get('/tcg-room/copies', { params }),
  visibleCards:    ()                  => api.get('/tcg-room/copies/visible'),
  moveCopies:      (moves)             => api.post('/tcg-room/copies/move', { moves }),
  moveToBinder:    (binder_id, copy_ids) => api.post('/tcg-room/copies/move-to-binder', { binder_id, copy_ids }),
  purchaseDisplay: (data)              => api.post('/tcg-room/display-items/purchase', data),
  furniture:       ()                  => api.get('/tcg-room/furniture'),
  inventory:       ()                  => api.get('/tcg-room/inventory'),
  purchaseFurniture: (data)            => api.post('/tcg-room/furniture/purchase', data),
  placeFurniture:  (id, data)          => api.post(`/tcg-room/furniture/${id}/place`, data),
  moveFurniture:   (id, data)          => api.post(`/tcg-room/furniture/${id}/move`, data),
  rotateFurniture: (id, data)          => api.post(`/tcg-room/furniture/${id}/rotate`, data),
  returnFurniture: (id, expected_revision) => api.post(`/tcg-room/furniture/${id}/return`, { expected_revision }),
  assignDisplay:   (data)              => api.put('/tcg-room/display-items/assignment', data),
  arrangeDisplay:  (id, data)          => api.post(`/tcg-room/display-items/${id}/arrange`, data),
  order:           (lines, delivery_delay_seconds = 5) => api.post('/tcg-room/orders', { lines, delivery_delay_seconds }),
  parcel:          (id)                => api.get(`/tcg-room/parcels/${id}`),
  collectParcel:   (id)                => api.post(`/tcg-room/parcels/${id}/collect`),
  placeParcel:     (id, data)          => api.post(`/tcg-room/parcels/${id}/place`, data),
  // Parcel openings prepare and serialize every card in every sealed pack;
  // a frozen 60k-entry pool can take longer than the default 30s API timeout.
  openParcel:      (id)                => api.post(`/tcg-room/parcels/${id}/open`, null, { timeout: 300000 }),
  openInventoryParcel: (id)            => api.post(`/tcg-room/inventory/parcels/${id}/open`, null, { timeout: 300000 }),
}

export const tcgTradersApi = {
  current:         ()                         => api.get('/tcg-traders/current'),
  roster:          ()                         => api.get('/tcg-traders/roster'),
  cards:           (cardIds)                  => api.post('/tcg-traders/cards', { card_ids: cardIds }),
  dialogue:        (visitId)                  => api.get(`/tcg-traders/${visitId}/dialogue`),
  respond:         (visitId, action)          => api.post(`/tcg-traders/${visitId}/dialogue`, { action }),
  inventory:       (visitId)                  => api.get(`/tcg-traders/${visitId}/inventory`),
  tradeCandidates: (visitId)                  => api.get(`/tcg-traders/${visitId}/trade-candidates`),
  sellQuote:       (visitId, copyIds, currency) => api.post('/tcg-traders/sell/quote', { visit_id: visitId, copy_ids: copyIds, currency }),
  buyOffer:        (visitId, inventoryId, currency) => api.post('/tcg-traders/buy/offer', { visit_id: visitId, inventory_id: inventoryId, currency }),
  barterQuote:     (visitId, inventoryIds, copyIds, credits = 0, shards = 0) => api.post('/tcg-traders/barter/quote', { visit_id: visitId, inventory_ids: inventoryIds, copy_ids: copyIds, credits, shards }),
  barterOffer:     (visitId, inventoryIds, copyIds, credits = 0, shards = 0) => api.post('/tcg-traders/barter/offer', { visit_id: visitId, inventory_ids: inventoryIds, copy_ids: copyIds, credits, shards }),
  requests:        (visitId)                  => api.get(`/tcg-traders/${visitId}/requests`),
  requestCard:     (visitId, cardIdentifier)  => api.post('/tcg-traders/requests', { visit_id: visitId, card_id: cardIdentifier }),
  gradeQuote:      (visitId, copyIds)         => api.post('/tcg-traders/grade/quote', { visit_id: visitId, copy_ids: copyIds }),
  grade:           (visitId, copyIds)         => api.post('/tcg-traders/grade', { visit_id: visitId, copy_ids: copyIds }),
  offers:          (visitId)                  => api.get(`/tcg-traders/${visitId}/offers`),
  accept:          (offerId)                  => api.post(`/tcg-traders/offers/${offerId}/accept`),
  refuse:          (offerId)                  => api.post(`/tcg-traders/offers/${offerId}/refuse`),
  history:         (limit = 100)              => api.get('/tcg-traders/history/transactions', { params: { limit } }),
}

// ── Arena (card battles against creators) ─────────────────────────────────────
export const arenaApi = {
  settings:    ()          => api.get('/arena/settings'),
  saveSettings: (data)     => api.put('/arena/settings', data),
  startTutorial: ()        => api.post('/arena/tutorial', null, { timeout: 120000 }),
  collection:  ()          => api.get('/arena/collection', { timeout: 120000 }),
  decks:       ()          => api.get('/arena/decks'),
  createDeck:  (data)      => api.post('/arena/decks', data),
  updateDeck:  (id, data)  => api.put(`/arena/decks/${id}`, data),
  deleteDeck:  (id)        => api.delete(`/arena/decks/${id}`),
  opponents:   ()          => api.get('/arena/opponents', { timeout: 120000 }),
  history:     ()          => api.get('/arena/matches'),
  activeMatch: ()          => api.get('/arena/matches/active'),
  match:       (id)        => api.get(`/arena/matches/${id}`),
  startMatch:  (data)      => api.post('/arena/matches', data, { timeout: 120000 }),
  // Logging a cum can take seconds; the board waits instead of racing ahead.
  action:      (id, data)  => api.post(`/arena/matches/${id}/action`, data, { timeout: 120000 }),
  summary:     ()          => api.get('/arena/summary'),
  creator:     (id)        => api.get(`/arena/creators/${id}`),
  portraitCandidates: (id, mood) => api.get(`/arena/creators/${id}/portrait-candidates`, { params: { mood } }),
  setPortrait: (id, data)  => api.put(`/arena/creators/${id}/portraits`, data),
  startRun:    (data)      => api.post('/arena/runs', data, { timeout: 120000 }),
  runBest:     ()          => api.get('/arena/runs/best'),
  stakePreview: (data)     => api.post('/arena/stakes/preview', data, { timeout: 120000 }),
  double:      (id, data)  => api.post(`/arena/matches/${id}/double`, data, { timeout: 120000 }),
  rankedMe:        ()       => api.get('/arena/ranked/me', { timeout: 120000 }),
  rankedStandings: ()       => api.get('/arena/ranked/standings', { timeout: 120000 }),
  rankedFeed:      ()       => api.get('/arena/ranked/feed'),
  rankedOpponents: ()       => api.get('/arena/ranked/opponents', { timeout: 120000 }),
  rankedStart:     (data)   => api.post('/arena/ranked/matches', data, { timeout: 120000 }),
  rankedPromotion: (data)   => api.post('/arena/ranked/promotion', data, { timeout: 120000 }),
}

export const cardMasksApi = {
  status:              ()        => api.get('/masks/status'),
  regenerate:          (imageId) => api.post(`/masks/image/${imageId}`),
  channelUrl:          (imageId, channel) => `/api/masks/channels/${imageId}/${channel}`,
}

// ── TCG: Economy ──────────────────────────────────────────────────────────────
export const economyApi = {
  balance: () => api.get('/economy/balance'),
}

// ── System / maintenance ──────────────────────────────────────────────────────
export const systemApi = {
  getReleaseSurvey: () => api.get('/system/release-survey'),
  health:    () => api.get('/system/health'),
  backup:    () => window.open('/api/system/backup', '_blank'),   // triggers browser download
  restart:   () => api.post('/system/restart'),
  getConfig:  () => api.get('/system/config'),
  setConfig:  (data_dir) => api.post('/system/config', { data_dir }),
  setGpuMode:   (use_gpu) => api.post('/system/config/gpu-mode', { use_gpu }),
  setFunscriptLibrary: (funscript_library_path) => api.post('/system/config/funscript-library', { funscript_library_path }),
  setIgnoreHiddenMedia: (enabled) => api.post('/system/config/ignore-hidden-media', { enabled }),
  setHoverClipPregen: (enabled) => api.post('/system/config/hover-clips', { enabled }),
  hoverClipStatus: () => api.get('/system/hover-clips/status'),
  getStartup:   ()        => api.get('/system/startup'),
  setStartup:   (enabled) => api.post('/system/startup', { enabled }),
  reset:        ()        => api.post('/system/reset'),
  consoleEntries: (last = 500) => api.get('/system/console', { params: { last } }),
  restore: (file) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/system/restore', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 30000,
    })
  },
  getVersion:    () => api.get('/system/version'),
  getChangelog:  (limit = 10) => api.get('/system/changelog', { params: { limit } }),
  mobileLink:    () => api.get('/system/mobile-link'),
  checkUpdate:   () => api.get('/system/update/check'),
  installUpdate: (download_url) => api.post('/system/update/install', { download_url }),
  updateStatus:  () => api.get('/system/update/status'),
  activityTracking:   () => api.get('/system/activity-tracking'),
  getPersonalMode:    () => api.get('/system/personal-mode'),
  unlockPersonalMode: (password) => api.post('/system/personal-mode/unlock', { password }),
  lockPersonalMode:   () => api.post('/system/personal-mode/lock'),
}

export const tasksApi = {
  queue:         ()        => api.get('/tasks'),
  cancelCurrent: ()        => api.delete('/tasks/current'),
  removeQueued:  (id)      => api.delete(`/tasks/queued/${id}`),
}

export const dedupApi = {
  computeHashes:        ()               => api.post('/dedup/compute-hashes'),
  cancel:               ()               => api.post('/dedup/cancel'),
  status:               ()               => api.get('/dedup/status'),
  groups:               (threshold = 10) => api.get('/dedup/groups', { params: { threshold } }),
  galleryOverlaps:      (threshold = 10) => api.get('/dedup/gallery-overlaps', { params: { threshold } }),
  imageMatches:         (id, threshold)  => api.get(`/dedup/image/${id}`, { params: { threshold } }),
  stats:                ()               => api.get('/dedup/stats'),
  ignorePermanent:      (imageIds)       => api.post('/dedup/ignore-permanent', { image_ids: imageIds }),
  clearIgnoredPermanent:()               => api.delete('/dedup/ignore-permanent'),
  ignoredCount:         ()               => api.get('/dedup/ignored-count'),
}

// ── Companion (Erika AI) ──────────────────────────────────────────────────────
export const companionApi = {
  getConfig:    ()      => api.get('/companion/config').catch(() => null),
  updateConfig: (d)     => api.patch('/companion/config', d),
  history:      (n=50, personaId=undefined) => api.get('/companion/history', { params: { limit: n, ...(personaId !== undefined ? { persona_id: personaId } : {}) } }),
  clearHistory: (personaId = undefined) => api.delete('/companion/history', {
    params: personaId !== undefined ? { persona_id: personaId } : {}
  }),
  sessionBreak: (personaId = undefined) => api.post('/companion/session-break', null, {
    params: personaId !== undefined ? { persona_id: personaId } : {}
  }),
  suggest:      ()      => fetch('/api/companion/suggest', { method: 'POST' }),
  ollamaStatus: ()      => api.get('/companion/ollama/status'),
  ollamaUnload: ()      => api.post('/companion/ollama/unload'),
  bond:         ()      => api.get('/companion/bond'),
  resetBond:    ()      => api.post('/companion/bond/reset'),
  avatarUrl:    ()      => '/api/companion/avatar',
  uploadAvatar: (file)  => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/companion/avatar', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  // Simulation ("Drama") Mode
  simStatus:    ()          => api.get('/companion/simulation/status'),
  simBoost:     (minutes=30) => api.post('/companion/simulation/boost', null, { params: { minutes } }),
  simStir:      ()          => api.post('/companion/simulation/stir'),
  // Group chats — send uses a long timeout: one batched LLM call can take minutes
  groups:       ()                  => api.get('/companion/groups'),
  createGroup:  (creatorIds, title) => api.post('/companion/groups', { creator_ids: creatorIds, title: title || undefined }),
  group:        (id)                => api.get(`/companion/groups/${id}`),
  groupSend:    (id, text)          => api.post(`/companion/groups/${id}/message`, { text }, { timeout: 600000 }),
  deleteGroup:  (id)                => api.delete(`/companion/groups/${id}`),
}

// ── Recap ─────────────────────────────────────────────────────────────────────
export const recapApi = {
  get: (period = 'month') => api.get('/recap', { params: { period } }),
  // Recap is hidden until enough usage is tracked; the backend is the authority.
  availability: () => api.get('/recap/availability'),
}

// ── Collection Curating ──────────────────────────────────────────────────────────
export const curationApi = {
  state:      ()            => api.get('/curation/state'),
  debt:       (mode = 'gallery') => api.get('/curation/debt', { params: { mode } }),
  // `exclude` is the ids already seen this sitting, so a long run never doubles back.
  next:       (exclude = []) => api.get('/curation/next', { params: { exclude: exclude.join(',') } }),
  gallery:    (id, allImages = false) => api.get(`/curation/gallery/${id}`, { params: { all_images: allImages } }),
  nextFile:   (exclude = []) => api.get('/curation/next-file', { params: { exclude: exclude.join(',') } }),
  file:       (id)          => api.get(`/curation/file/${id}`),
  save:       (body)        => api.post('/curation/save', body),
  saveFile:   (body)        => api.post('/curation/save-file', body),
  snooze:     (id, days)    => api.post('/curation/snooze', { gallery_id: id, days }),
  snoozeFile: (id, days)    => api.post('/curation/snooze-file', { image_id: id, days }),
  pin:        (id)          => api.post('/curation/pin', { gallery_id: id }),
  focus:      (creatorId)   => api.post('/curation/focus', { creator_id: creatorId }),
  beloved:    ()            => api.get('/curation/beloved'),
}

export default api
