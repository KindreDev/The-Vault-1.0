// Every Dashboard section, where it lives and whether it starts switched on.
// The saved layout is a list per column of { id, on, rows?, tab? }. Sections
// added in later versions are appended to their column using `defaultOn`, so
// new optional widgets show up in "Add widgets", never on the page uninvited.
export const SECTIONS = {
  // Top strip
  stats:               { column: 'top',  label: 'Stats strip',            desc: 'Totals for files, galleries, creators and size', defaultOn: true },
  // Main column, built in
  hero:                { column: 'main', label: 'Quick actions',          desc: 'Curating, card collection and session start', defaultOn: true },
  favorites:           { column: 'main', label: 'Your favorites',         desc: 'Your favorite creators', defaultOn: true, rows: true },
  discover:            { column: 'main', label: 'Discover',               desc: 'For you, hidden gems and random picks', defaultOn: true, rows: true },
  recent:              { column: 'main', label: 'Recently added',         desc: 'Newest galleries', defaultOn: true, rows: true },
  creator_hof:         { column: 'main', label: 'Creator Hall of Fame',   desc: 'Your top 4 creators', defaultOn: true },
  // Main column, optional
  on_this_day:         { column: 'main', label: 'On this day',            desc: 'Files and galleries from this day in past years', rows: true },
  forgotten:           { column: 'main', label: 'Forgotten favorites',    desc: 'Rated 9+ or came to, not opened in 6 months', rows: true },
  unfinished:          { column: 'main', label: 'Unfinished galleries',   desc: 'Galleries you started but didn\'t finish', rows: true },
  never_touched:       { column: 'main', label: 'Never touched',          desc: 'Random galleries you have never opened', rows: true },
  tag_of_day:          { column: 'main', label: 'Tag of the day',         desc: 'One of your taste tags, new every day', rows: true },
  new_from_favs:       { column: 'main', label: 'New from favorites',     desc: 'Newest galleries of your favorite creators', rows: true },
  neglected_creators:  { column: 'main', label: 'Neglected creators',     desc: 'Big creators you haven\'t opened in 90 days', rows: true },
  recently_rated:      { column: 'main', label: 'Recently rated',         desc: 'Your latest ratings', rows: true },
  unplayed_scripted:   { column: 'main', label: 'Unplayed scripted videos', desc: 'Funscripted videos you never played', rows: true },
  top_funscripts:      { column: 'main', label: 'Top funscripts',         desc: 'Most gooned scripted videos and most played scripts', rows: true },
  // Side column, built in
  tools:               { column: 'rail', label: 'Tools',                  desc: 'Spin, scan, Loading Bay, curate, AI tagging', defaultOn: true },
  quests:              { column: 'rail', label: 'Quests',                 desc: 'Daily and weekly quests', defaultOn: true },
  tags:                { column: 'rail', label: 'Tags',                   desc: 'Trending, top and paired tags', defaultOn: true },
  wallet:              { column: 'rail', label: 'Wallet',                 desc: 'Credits and shards', defaultOn: true },
  // Side column, optional
  horoscope:           { column: 'rail', label: 'Gooner horoscope',       desc: 'A daily reading from your taste' },
  device:              { column: 'rail', label: 'Device status',          desc: 'Connection and quick connect' },
  dm_pings:            { column: 'rail', label: 'DM pings',               desc: 'Unread messages' },
  vaultgram:           { column: 'rail', label: 'VaultGram',              desc: 'Latest feed posts' },
  pack_timer:          { column: 'rail', label: 'Pack timer',             desc: 'Daily spin, free packs, next release' },
  collection_progress: { column: 'rail', label: 'Collection progress',    desc: 'Release and set completion' },
  newest_pulls:        { column: 'rail', label: 'Newest pulls',           desc: 'Your latest cards' },
  disk_usage:          { column: 'rail', label: 'Disk usage',             desc: 'Space on the drives the Vault uses' },
  arena:               { column: 'rail', label: 'Arena',                  desc: 'Your record and the set you won today' },
}

export const COLUMNS = ['top', 'main', 'rail']

const ids = (column) => Object.keys(SECTIONS).filter(id => SECTIONS[id].column === column)

// Saved layout (or null) → a complete layout with every known section.
export function mergeLayout(saved) {
  const out = { v: 1 }
  for (const column of COLUMNS) {
    const seen = new Set()
    const list = []
    for (const entry of saved?.[column] ?? []) {
      if (!entry || !SECTIONS[entry.id] || SECTIONS[entry.id].column !== column || seen.has(entry.id)) continue
      seen.add(entry.id)
      list.push({ ...entry, on: !!entry.on })
    }
    for (const id of ids(column)) {
      if (!seen.has(id)) list.push({ id, on: !!SECTIONS[id].defaultOn })
    }
    out[column] = list
  }
  return out
}

export function findEntry(layout, id) {
  return layout?.[SECTIONS[id]?.column]?.find(e => e.id === id)
}

export function updateEntry(layout, id, patch) {
  const column = SECTIONS[id].column
  return { ...layout, [column]: layout[column].map(e => e.id === id ? { ...e, ...patch } : e) }
}

// Turning a section on puts it at the end of its column's visible sections.
export function showSection(layout, id) {
  const column = SECTIONS[id].column
  const list = layout[column].filter(e => e.id !== id)
  const entry = { ...(layout[column].find(e => e.id === id) || { id }), on: true }
  const lastOn = list.reduce((acc, e, i) => (e.on ? i : acc), -1)
  list.splice(lastOn + 1, 0, entry)
  return { ...layout, [column]: list }
}

// Moves a section past its nearest visible neighbour (hidden ones are skipped).
export function moveSection(layout, id, dir) {
  const column = SECTIONS[id].column
  const list = [...layout[column]]
  const from = list.findIndex(e => e.id === id)
  let to = from + dir
  while (to >= 0 && to < list.length && !list[to].on) to += dir
  if (from < 0 || to < 0 || to >= list.length) return layout
  const [entry] = list.splice(from, 1)
  list.splice(to, 0, entry)
  return { ...layout, [column]: list }
}
