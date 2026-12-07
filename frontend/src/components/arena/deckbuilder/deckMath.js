// Deck rules and helpers for the deck builder (rules §4.3).
export const DECK_SIZE = 20
export const MAX_BOND = 3
export const PERFORMER_ROLES = new Set(['scene', 'cosplay', 'collab'])
export const SKILL_ROLES = new Set(['gallery', 'hof'])
export const RARITY_OF_COST = { 1: 'C', 2: 'R', 3: 'SR', 4: 'UR', 5: 'SPR' }
// The curve Auto-fill aims for: enough cheap cards to play from turn 1.
const CURVE = { 1: 4, 2: 5, 3: 5, 4: 4, 5: 2 }
const MAX_SKILLS = 6

export function maxCopies(card) {
  return card.role === 'hof' || card.rarity === 'SPR' ? 1 : 3
}

export function goonScore(card) {
  const g = card?.gooned || {}
  return (g.cums || 0) * 10 + (g.edges || 0) * 2 + (g.views || 0)
}

export function deckSize(draft) {
  return draft.slots.reduce((n, s) => n + s.count, 0)
}

export function copiesIn(draft, cardId) {
  return draft.slots.find(s => s.card_id === cardId)?.count || 0
}

// How many more copies of this card the deck can take.
export function room(draft, card) {
  return Math.max(0, Math.min(card.owned, maxCopies(card)) - copiesIn(draft, card.card_id))
}

export function addCard(draft, card) {
  if (card.role === 'leader') return { ...draft, leader_card_id: card.card_id }
  if (card.role === 'bond') {
    if (draft.relic_card_ids.includes(card.card_id) || draft.relic_card_ids.length >= MAX_BOND) return draft
    return { ...draft, relic_card_ids: [...draft.relic_card_ids, card.card_id] }
  }
  if (deckSize(draft) >= DECK_SIZE || room(draft, card) <= 0) return draft
  const has = draft.slots.some(s => s.card_id === card.card_id)
  return {
    ...draft,
    slots: has ? draft.slots.map(s => (s.card_id === card.card_id ? { ...s, count: s.count + 1 } : s))
      : [...draft.slots, { card_id: card.card_id, count: 1 }],
  }
}

export function removeCard(draft, card) {
  if (card.role === 'leader') return { ...draft, leader_card_id: null }
  if (card.role === 'bond') return { ...draft, relic_card_ids: draft.relic_card_ids.filter(id => id !== card.card_id) }
  return { ...draft, slots: draft.slots.map(s => (s.card_id === card.card_id ? { ...s, count: s.count - 1 } : s)).filter(s => s.count > 0) }
}

// Fill the empty slots: cards of `prefer` creators first, then the cards you
// goon to most, along a cost curve, one copy of each before second copies,
// and no more than 6 Skills.
export function autoFill(draft, collection, prefer = []) {
  const preferred = new Set(prefer)
  const byId = Object.fromEntries(collection.map(c => [c.card_id, c]))
  let next = { ...draft, slots: draft.slots.map(s => ({ ...s })) }
  const pool = collection.filter(c => PERFORMER_ROLES.has(c.role) || SKILL_ROLES.has(c.role))
  const score = c => ((c.creators || []).some(id => preferred.has(id)) ? 1e9 : 0) + goonScore(c) * 10 + c.card_id / 1e7
  pool.sort((a, b) => score(b) - score(a))
  const skills = () => next.slots.reduce((n, s) => n + (SKILL_ROLES.has(byId[s.card_id]?.role) ? s.count : 0), 0)
  const perCost = cost => next.slots.reduce((n, s) => n + (byId[s.card_id]?.cost === cost ? s.count : 0), 0)
  const fits = (c, firstCopyOnly) => room(next, c) > 0 && (!firstCopyOnly || copiesIn(next, c.card_id) === 0)
    && (!SKILL_ROLES.has(c.role) || skills() < MAX_SKILLS)
  const take = (c) => { next = addCard(next, c) }
  for (const firstCopyOnly of [true, false]) {
    for (const cost of [1, 2, 3, 4, 5]) {
      for (const c of pool) {
        if (deckSize(next) >= DECK_SIZE) return next
        if (c.cost === cost && perCost(cost) < CURVE[cost] && fits(c, firstCopyOnly)) take(c)
      }
    }
  }
  // The curve couldn't be met with what you own: fill with the best of the rest.
  for (const firstCopyOnly of [true, false]) {
    for (const c of pool) {
      if (deckSize(next) >= DECK_SIZE) return next
      while (deckSize(next) < DECK_SIZE && fits(c, firstCopyOnly)) {
        take(c)
        if (firstCopyOnly) break
      }
    }
  }
  return next
}
