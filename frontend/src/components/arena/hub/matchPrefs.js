import { useState } from 'react'

// The deck and difficulty you used last, shared by Quick match, Custom match and
// the pre-match screen, so a rematch or the next fight is one click.
const KEYS = { deck: 'vault_arena_last_deck', difficulty: 'vault_arena_last_difficulty' }
const DIFF_IDS = ['easy', 'normal', 'brutal']

function read(key) {
  try { return localStorage.getItem(key) } catch { return null }
}
function write(key, value) {
  try { localStorage.setItem(key, String(value)) } catch { /* private window */ }
}

export function useMatchPrefs(decks) {
  const playable = decks.filter(d => d.validation?.valid)
  const [deckPick, setDeckPick] = useState(() => Number(read(KEYS.deck)) || null)
  const [difficulty, setDiffNow] = useState(() => (DIFF_IDS.includes(read(KEYS.difficulty)) ? read(KEYS.difficulty) : 'normal'))
  const deckId = playable.some(d => d.id === deckPick) ? deckPick : (playable[0]?.id ?? null)
  return {
    playable,
    deckId,
    deck: playable.find(d => d.id === deckId) || null,
    setDeckId: id => { setDeckPick(id); write(KEYS.deck, id) },
    difficulty,
    setDifficulty: id => { setDiffNow(id); write(KEYS.difficulty, id) },
  }
}

// The Scene a "flip" Bond relic turns into an action when you skip the setup screen.
export function defaultFlip(deck, byId) {
  if (!deck || !(deck.relic_card_ids || []).some(id => byId[id]?.relic?.kind === 'flip')) return null
  return [...new Set((deck.slots || []).map(s => s.card_id))].find(id => byId[id]?.role === 'scene') ?? null
}
