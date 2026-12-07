// Readable card names for Arena text (log, deck list, stake picker). The card
// face itself keeps its printed title; this only tidies raw folder names like
// "[2021.10]Alina Becker - OF Zero Two" or "Lady - 2B _40 FILES __ 109 MB_ _ CYBERDROP.M".

const NOISE = [
  /[\s_]*\d+\s*files\b.*$/i,                    // "_40 FILES __ 37.94 MB_ _ CYBERDROP.M"
  /[\s_]*\d+(\.\d+)?\s*(mb|gb)\b.*$/i,           // "… 1.2 GB"
  /^\s*[[(]\s*\d{4}([.\-/]\d{1,2}){0,2}\s*[\])]\s*/, // "[2021.10]"
  /[\s_-]+(4k|hd|uhd|1080p|2160p)\s*$/i,         // "_4K"
]

export function cleanTitle(raw, creatorName = '') {
  let s = String(raw || '')
  for (const re of NOISE) s = s.replace(re, '')
  s = s.replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  // "Kalinka - Lady Alcina Dimitrescu" when the creator is Kalinka Fox
  const first = String(creatorName || '').split(/\s+/)[0]
  if (first && first.length > 2) {
    const re = new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^-–:]*\\s[-–:]\\s+`, 'i')
    if (re.test(s)) s = s.replace(re, '')
  }
  s = s.replace(/^[\s\-–:·]+|[\s\-–:·]+$/g, '')
  // ALL-CAPS names read as shouting: title-case them
  if (s.length > 3 && s === s.toUpperCase() && /[A-Z]/.test(s)) {
    s = s.split(' ').map(w => (/\d/.test(w) || w.length <= 2 ? w : w.split('-').map(p => p.charAt(0) + p.slice(1).toLowerCase()).join('-'))).join(' ')
  }
  return s
}

// Folder names that say nothing about the set: show the creator instead.
export const JUNK = /^(png|jpe?g|webp|gif|mp4|webm|raw|pics?|photos?|images?|imgs?|videos?|vids?|new folder|set|misc|other|extras?|bonus|thumbnails?|not phone|phone|mobile|backstages?|bts|[#\d\s._-]+|\d{1,2}\.?\s+[a-z]{3,9}\.?\s+\d{2,4})$/i

// The best short name for a card: its set name for Scenes and Galleries, else
// the printed name (creator, cosplay or collab).
export function cardLabel(card, face) {
  if (!face) return ''
  const role = card?.role
  if ((role === 'scene' || role === 'gallery') && face.gallery_name) {
    const title = cleanTitle(face.gallery_name, face.creator_name)
    if (title && title.length > 1 && !JUNK.test(title)) return title
  }
  // A junk printed name ("#166", "Thumbnails") reads as the creator instead.
  const printed = face.display_name || face.gallery_name || ''
  const tidy = cleanTitle(printed, face.creator_name)
  if (tidy && tidy.length > 1 && !JUNK.test(tidy)) return tidy
  return face.creator_name || printed || ''
}
