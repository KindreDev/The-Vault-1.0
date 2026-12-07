import { JUNK, cleanTitle } from '../cardNames'

// Small images for the Arena menus. The API hands out full-size originals
// (creator avatars, card art); menus only need a few hundred pixels.

const AVATAR = /^\/api\/creators\/(\d+)\/avatar$/
const FILE = /^\/api\/images\/(\d+)\/file$/

// A creator avatar resized and cached by the server (animated ones stay animated).
export function avatarThumb(url, size = 400) {
  const match = AVATAR.exec(url || '')
  return match ? `/api/creators/${match[1]}/avatar-thumb?size=${size}` : url
}

// Card art as the cached 720 px preview (EXIF-rotated, like the original shows).
function artThumb(url) {
  const match = FILE.exec(url || '')
  if (match) return `/api/images/${match[1]}/preview?w=720`
  return avatarThumb(url, 720)
}

const isVideo = (visual, face) => String(visual?.media_type || visual?.mediaType || face?.media_type || '').startsWith('video')

// The same card payload with small art, for card faces drawn at menu size.
// Video faces keep their source so they still play.
// Scene cards print their raw folder name down the side ("…_40 FILES __ 37.94 MB_");
// the Arena shows the tidied name instead (display only, the card itself is untouched).
function tidyRecipe(visual) {
  const snap = visual?.recipe?.snapshot
  if (!snap?.subjectName) return visual
  const clean = cleanTitle(snap.subjectName, snap.creatorName)
  const subjectName = clean && clean.length > 1 && !JUNK.test(clean) ? clean : snap.creatorName
  if (!subjectName || subjectName === snap.subjectName) return visual
  return { ...visual, recipe: { ...visual.recipe, snapshot: { ...snap, subjectName } } }
}

const LIGHT = new WeakMap()

export function lightFace(face) {
  if (!face || typeof face !== 'object') return face
  const cached = LIGHT.get(face)
  if (cached) return cached
  const out = { ...face }
  for (const key of Object.keys(out)) {
    if (key.endsWith('_visual') && out[key] && typeof out[key] === 'object') out[key] = tidyRecipe(out[key])
  }
  if (!isVideo(null, face)) {
    if (out.image_url) out.image_url = artThumb(out.image_url)
    if (out.creator_avatar) out.creator_avatar = avatarThumb(out.creator_avatar, 720)
  }
  for (const key of Object.keys(out)) {
    const visual = out[key]
    if (!key.endsWith('_visual') || !visual || typeof visual !== 'object' || isVideo(visual, face)) continue
    out[key] = {
      ...visual,
      art_url: artThumb(visual.art_url),
      stack_art_urls: Array.isArray(visual.stack_art_urls) ? visual.stack_art_urls.map(artThumb) : visual.stack_art_urls,
    }
  }
  LIGHT.set(face, out)
  return out
}

// One still picture for a card (deck strips, deck box covers).
export function cardArt(face) {
  if (!face) return null
  for (const key of Object.keys(face)) {
    const visual = face[key]
    if (key.endsWith('_visual') && visual && typeof visual === 'object') {
      const url = visual.poster_url || visual.art_url || visual.stack_art_urls?.[0]
      if (!url) continue
      if (isVideo(visual, face) && !visual.poster_url) {
        const match = FILE.exec(url)
        return match ? `/api/images/${match[1]}/thumb` : null   // the video's poster frame
      }
      return artThumb(url)
    }
  }
  if (face.thumb_url) return face.thumb_url
  if (face.image_url) return artThumb(face.image_url)
  if (face.creator_avatar) return avatarThumb(face.creator_avatar, 720)
  return face.gallery_cover || null
}

// Focal point of the art, so cropped strips keep the face in view.
export function artPosition(face) {
  const x = face?.image_focal_x ?? 0.5
  const y = face?.image_focal_y ?? 0.3
  return `${Math.round(x * 100)}% ${Math.round(y * 100)}%`
}
