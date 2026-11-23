// Shape, sort and filter rules for the Funscripts library. The server owns the
// analysis (labels come from backend/services/funscripts.py); this module only
// normalises records and applies the user's view choices.

export const FILTERS = {
  intensity: ['All intensity', 'Intense', 'High', 'Medium', 'Low'],
  speed: ['All speed', 'Very fast', 'Fast', 'Moderate', 'Slow'],
  range: ['All range', 'Full-range', 'Mid-range', 'Short strokes'],
  focus: ['All focus', 'High-zone', 'Low-zone', 'Balanced'],
  axes: ['All axes', 'Single axis', 'Multi-axis'],
  linked: ['Any video', 'Has video', 'No video'],
  compatibility: ['All compatibility', 'Vibrator compatible'],
}

export const SORTS = [
  ['title', 'Name'], ['added', 'Date added'], ['rating', 'Rating'], ['last_played', 'Last played'],
  ['max_speed', 'Max speed'], ['avg_speed', 'Avg speed'], ['intensity', 'Intensity'],
  ['duration', 'Duration'], ['actions', 'Actions'], ['stroke_depth', 'Stroke depth'],
  ['active_time', 'Active time'], ['coverage', 'Coverage'], ['high_focus', 'High-zone time'],
  ['low_focus', 'Low-zone time'], ['axes', 'Axis count'], ['creator', 'Script creator'],
]

export const TEXT_SORTS = new Set(['title', 'creator'])
export const DEFAULT_SORT_DIRECTIONS = { title: 'asc', creator: 'asc' }

// Column headers that sort, in display order (null = not sortable).
export const COLUMN_SORTS = [
  ['title', 'Script'], ['duration', 'Duration'], ['actions', 'Actions'],
  ['max_speed', 'Max Speed'], ['avg_speed', 'Avg Speed'], [null, 'Labels'],
]

export function unwrap(data) {
  if (Array.isArray(data)) return data
  return data?.items || data?.scripts || []
}

export function normalizeScript(raw) {
  const sourceVideo = raw.source_video || raw.source_image || null
  const axes = Array.isArray(raw.axes) && raw.axes.length ? raw.axes : ['L0']
  const manualTags = raw.manual_tags || []
  const metaTags = raw.meta_tags || []
  const tags = manualTags.map(tag => tag.name).filter(Boolean)
  const fileTitle = String(raw.name || '').replace(/\.funscript$/i, '')
  return {
    ...raw,
    title: raw.title || fileTitle || 'Untitled script',
    fileTitle,
    author: raw.creator || '',
    videoCreators: sourceVideo?.creators || [],
    galleryName: sourceVideo?.gallery_name || '',
    duration: Number(raw.duration || 0),
    actions: Number(raw.action_count || 0),
    rating: Number(raw.rating || 0),
    avg_speed: Number(raw.avg_speed || 0),
    max_speed: Number(raw.max_speed || 0),
    intensity: Number(raw.intensity || 0),
    intensityLabel: raw.intensity_label || 'Unanalyzed',
    focus: raw.focus_label || 'Unclassified',
    range: raw.range_label || 'Unclassified',
    stroke_depth: Number(raw.stroke_depth || 0),
    axes,
    tags,
    manualTags,
    metaTags,
    favorite: Boolean(raw.favorite ?? raw.is_favorite),
    last_played: raw.last_played_at || null,
    added: raw.created_at || null,
    health: raw.health || 'Needs review',
    active_time: Number(raw.active_time || 0),
    coverage: Number(raw.coverage || 0),
    sourceVideo,
    image_id: raw.source_image_id ?? sourceVideo?.id ?? null,
    gallery_id: sourceVideo?.gallery_id ?? null,
    multi_axis: Boolean(raw.multi_axis),
    vibrator_compatible: Boolean(raw.vibrator_compatible),
    duplicateCount: Number(raw.duplicate_count || 1),
    heatmap: raw.heatmap || null,
  }
}

export function formatDuration(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return '—'
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = String(Math.floor(value % 60)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

export function formatMetric(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.round(number).toLocaleString() : '—'
}

export function relativeDate(value) {
  if (!value) return 'Never'
  const time = new Date(value).getTime()
  if (!Number.isFinite(time)) return 'Never'
  const days = Math.floor((Date.now() - time) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} wk ago`
  return new Date(time).toLocaleDateString()
}

function sortValue(script, key) {
  switch (key) {
    case 'title': return script.title || ''
    case 'creator': return script.author || '￿'
    case 'last_played': return script.last_played ? new Date(script.last_played).getTime() || 0 : 0
    case 'added': return script.added ? new Date(script.added).getTime() || 0 : 0
    case 'axes': return script.axes.length
    default: return Number(script[key] || 0)
  }
}

export function sortScripts(records, key, direction) {
  const multiplier = direction === 'asc' ? 1 : -1
  return [...records].sort((a, b) => {
    const left = sortValue(a, key)
    const right = sortValue(b, key)
    const result = TEXT_SORTS.has(key)
      ? String(left).localeCompare(String(right), undefined, { sensitivity: 'base', numeric: true })
      : left - right
    if (result) return result * multiplier
    return String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base', numeric: true })
  })
}

function searchText(script) {
  return [script.title, script.fileTitle, script.author, script.galleryName, script.sourceVideo?.filename,
    ...script.videoCreators, ...script.tags, ...script.metaTags, script.metadata?.performers?.join?.(' ')]
    .filter(Boolean).join(' ').toLowerCase()
}

function passesFilter(script, key, value) {
  if (!value || value === FILTERS[key]?.[0]) return true
  switch (key) {
    case 'intensity': return script.intensityLabel === value
    case 'speed': {
      const speed = script.avg_speed
      return value === 'Slow' ? speed < 120 : value === 'Moderate' ? speed >= 120 && speed < 240
        : value === 'Fast' ? speed >= 240 && speed < 360 : speed >= 360
    }
    case 'range': return script.range === value
    case 'focus': return script.focus === value
    case 'axes': return value === 'Multi-axis' ? script.axes.length > 1 : script.axes.length <= 1
    case 'linked': return value === 'Has video' ? Boolean(script.image_id) : !script.image_id
    case 'compatibility': return script.vibrator_compatible
    default: return true
  }
}

export const TABS = ['all', 'favorites', 'repair', 'duplicates', 'playlists']

export function filterScripts(scripts, { tab, search, tagSearch, filters }) {
  const q = search.trim().toLowerCase()
  const tq = tagSearch.trim().toLowerCase()
  return scripts.filter(script => {
    if (tab === 'favorites' && !script.favorite) return false
    if (tab === 'repair' && !(script.health_status !== 'healthy' || !script.image_id)) return false
    if (tab === 'duplicates' && script.duplicateCount < 2) return false
    if (q && !searchText(script).includes(q)) return false
    if (tq && ![...script.tags, ...script.metaTags].some(tag => String(tag).toLowerCase().includes(tq))) return false
    return Object.entries(filters).every(([key, value]) => passesFilter(script, key, value))
  })
}

export function intensityTone(label) {
  return label === 'Intense' ? 'danger' : label === 'High' ? 'pink' : label === 'Medium' ? 'amber' : 'neutral'
}
