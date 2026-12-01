import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { dashboardApi } from '../../lib/api'
import { useT } from '../../i18n'
import { findEntry, mergeLayout, moveSection, showSection, updateEntry } from './dashboardLayout'

const KEY = ['dashboard-layout']

// Saves go out one at a time and only the newest waiting layout is sent, so
// quick clicks can't land out of order and leave an older layout saved.
const NONE = Symbol('none')
let waiting = NONE
let running = false

async function flush(onError) {
  if (running) return
  running = true
  while (waiting !== NONE) {
    const body = waiting
    waiting = NONE
    try { await dashboardApi.saveLayout(body) } catch { onError() }
  }
  running = false
}

// The Dashboard layout, saved in the backend so it survives reinstalls.
// Changes apply instantly and save in the background.
export function useDashboardLayout() {
  const t = useT()
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => dashboardApi.layout().then(r => r.data.layout ?? null),
    staleTime: Infinity,
  })
  const layout = useMemo(() => mergeLayout(query.data), [query.data])

  const save = useCallback((next) => {
    qc.setQueryData(KEY, next)
    waiting = next
    flush(() => toast.error(t('Could not save the dashboard layout')))
  }, [qc, t])

  // Edits chain off the cached layout, not this render's copy, so several
  // quick edits in a row all stack up instead of replacing each other.
  const current = () => mergeLayout(qc.getQueryData(KEY))

  return {
    layout,
    ready: !query.isPending,
    entry:  (id) => findEntry(layout, id),
    set:    (id, patch) => save(updateEntry(current(), id, patch)),
    show:   (id) => save(showSection(current(), id)),
    hide:   (id) => save(updateEntry(current(), id, { on: false })),
    move:   (id, dir) => save(moveSection(current(), id, dir)),
    reset:  () => save(null),
  }
}
