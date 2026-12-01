// What the other creator is to the profile you're on. Keys match the
// `relation` field from GET /creators/:id/connections.
export const RELATION_LABELS = {
  friend: 'Friend',
  partner: 'Partner',
  agency: 'Same agency',
  oc: 'Their OC',
  creator_of_this: 'Original creator',
}

export const RELATION_COLORS = {
  friend: 'var(--c-green)',
  partner: 'var(--c-pink)',
  agency: 'var(--c-amber)',
  oc: 'var(--c-accent)',
  creator_of_this: 'var(--c-accent)',
}

export function avatarSrc(creator, size = 160) {
  if (!creator?.avatar_path) return null
  return `/api/creators/${creator.id}/avatar-thumb?size=${size}&v=${encodeURIComponent(creator.avatar_path)}`
}
