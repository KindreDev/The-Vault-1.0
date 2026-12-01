import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Copy, Heart, ListMusic, LoaderCircle, Plus, RefreshCw, Search, SlidersHorizontal, Tag } from 'lucide-react'
import toast from 'react-hot-toast'
import { funscriptsApi, imagesApi } from '../lib/api'
import { useFunscriptPlayerStore } from '../store/funscriptPlayerStore'
import { LocalizedText, useT } from '../i18n'
import ScriptRow from '../components/funscripts/ScriptRow'
import ScriptInspector from '../components/funscripts/ScriptInspector'
import ScriptSidebar from '../components/funscripts/ScriptSidebar'
import ScriptPlaylistView from '../components/funscripts/ScriptPlaylistView'
import { ListHead } from '../components/funscripts/ScriptList'
import { DropdownSelect, InlinePlaylistChooser, InlineTagEditor } from '../components/funscripts/ScriptControls'
import {
  DEFAULT_SORT_DIRECTIONS, FILTERS, SORTS, TEXT_SORTS, filterScripts, normalizeScript, sortScripts, unwrap,
} from '../components/funscripts/scriptModel'
import './funscripts.css'
import '../components/funscripts/scriptLibrary.css'

const PAGE_SIZE = 50

async function fetchAllScripts() {
  const pageSize = 500
  const first = (await funscriptsApi.list({ limit: pageSize, skip: 0 })).data
  const total = Number(first?.total ?? unwrap(first).length)
  const items = [...unwrap(first)]
  for (let skip = pageSize; skip < total; skip += pageSize) {
    items.push(...unwrap((await funscriptsApi.list({ limit: pageSize, skip })).data))
  }
  return { ...(first || {}), items, total }
}

export default function Funscripts() {
  const t = useT()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [tab, setTab] = useState('all')
  const [search, setSearch] = useState('')
  const [tagSearch, setTagSearch] = useState('')
  const [sort, setSort] = useState('max_speed')
  const [sortDirection, setSortDirection] = useState('desc')
  const [filters, setFilters] = useState({})
  // ?script=<id> (from the Dashboard's Top funscripts) opens on that script.
  const [searchParams] = useSearchParams()
  const [selectedId, setSelectedId] = useState(() => Number(searchParams.get('script')) || null)
  const [page, setPage] = useState(1)
  const [tagDraft, setTagDraft] = useState('')
  const [tagTargetId, setTagTargetId] = useState(null)
  const [chooserFor, setChooserFor] = useState(null)
  const [pendingPlaylistScript, setPendingPlaylistScript] = useState(null)
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(null)
  const [showCreate, setShowCreate] = useState(false)

  const { data: scriptsData, isLoading, isError } = useQuery({ queryKey: ['funscripts'], queryFn: fetchAllScripts, staleTime: 30000 })
  const { data: playlistsData } = useQuery({ queryKey: ['funscript-playlists'], queryFn: () => funscriptsApi.playlists.list().then(r => r.data), staleTime: 30000 })
  const { data: playlistDetail } = useQuery({
    queryKey: ['funscript-playlist', selectedPlaylistId],
    queryFn: () => funscriptsApi.playlists.get(selectedPlaylistId).then(r => r.data),
    enabled: Boolean(selectedPlaylistId), staleTime: 30000,
  })
  const scripts = useMemo(() => unwrap(scriptsData).map(normalizeScript), [scriptsData])
  const playlists = useMemo(() => unwrap(playlistsData), [playlistsData])
  const playlistScripts = useMemo(() => unwrap(playlistDetail).map(normalizeScript), [playlistDetail])
  const summary = scriptsData?.summary || {}

  const player = useFunscriptPlayerStore
  const queue = useFunscriptPlayerStore(s => s.queue)
  const currentScript = useFunscriptPlayerStore(s => s.current)

  useEffect(() => {
    if (!selectedPlaylistId && playlists.length) setSelectedPlaylistId(playlists[0].id)
  }, [playlists, selectedPlaylistId])

  const selected = useMemo(() => scripts.find(s => s.id === selectedId) || playlistScripts.find(s => s.id === selectedId) || null,
    [scripts, playlistScripts, selectedId])
  const duplicates = useMemo(() => selected?.duplicateCount > 1
    ? scripts.filter(s => s.content_hash === selected.content_hash && s.id !== selected.id) : [], [scripts, selected])
  const availableTags = useMemo(() => Array.from(new Set(scripts.flatMap(s => s.tags))).sort((a, b) => a.localeCompare(b)), [scripts])

  const refresh = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['funscripts'] })
    qc.invalidateQueries({ queryKey: ['funscript-playlist'] })
    qc.invalidateQueries({ queryKey: ['funscript-playlists'] })
  }, [qc])
  const failed = message => error => toast.error(error?.response?.data?.detail || t(message))

  const updateMut = useMutation({ mutationFn: ({ id, data }) => funscriptsApi.update(id, data), onSuccess: refresh, onError: failed('Could not update script') })
  const addTagMut = useMutation({ mutationFn: ({ id, tag }) => funscriptsApi.addTag(id, tag), onSuccess: () => { setTagTargetId(null); setTagDraft(''); refresh() }, onError: failed('Could not add tag') })
  const removeTagMut = useMutation({ mutationFn: ({ id, tagId }) => funscriptsApi.removeTag(id, tagId), onSuccess: refresh, onError: failed('Could not remove tag') })
  const linkMut = useMutation({ mutationFn: ({ id, imageId }) => funscriptsApi.linkVideo(id, imageId), onSuccess: () => { toast.success(t('Script linked to the video')); refresh(); qc.invalidateQueries({ queryKey: ['gallery-images'] }) }, onError: failed('Could not link the script') })
  const unlinkMut = useMutation({ mutationFn: id => funscriptsApi.unlinkVideo(id), onSuccess: () => { toast.success(t('Script unlinked from its video')); refresh() }, onError: failed('Could not unlink the script') })
  const forgetMut = useMutation({ mutationFn: id => funscriptsApi.forget(id), onSuccess: () => { setSelectedId(null); refresh() }, onError: failed('Could not forget this entry') })
  const analyzeMut = useMutation({
    mutationFn: () => funscriptsApi.analyze({}),
    onSuccess: response => {
      const r = response?.data || {}
      const parts = [t('{count} analyzed', { count: r.indexed ?? 0 })]
      if (r.created) parts.push(t('{count} new', { count: r.created }))
      if (r.matched) parts.push(t('{count} linked to videos', { count: r.matched }))
      if (r.carried_over) parts.push(t('{count} moved files reconnected', { count: r.carried_over }))
      toast.success(parts.join(' · '))
      if (r.ambiguous?.length) toast(t('{count} repository scripts match several videos with the same name. Link them from the inspector.', { count: r.ambiguous.length }), { icon: '⚠️' })
      refresh()
    },
    onError: failed('Could not analyze repository'),
  })
  const addToPlaylistMut = useMutation({ mutationFn: ({ playlistId, scriptId }) => funscriptsApi.playlists.addScript(playlistId, scriptId), onSuccess: () => { toast.success(t('Added to script playlist')); setChooserFor(null); refresh() }, onError: failed('Could not add to playlist') })
  const removeFromPlaylistMut = useMutation({ mutationFn: ({ playlistId, scriptId }) => funscriptsApi.playlists.removeScript(playlistId, scriptId), onSuccess: refresh, onError: failed('Could not remove from playlist') })
  const reorderMut = useMutation({
    mutationFn: ({ playlistId, ids }) => funscriptsApi.playlists.reorder(playlistId, ids),
    onMutate: ({ playlistId, ids }) => {
      qc.setQueryData(['funscript-playlist', playlistId], old => old ? { ...old, scripts: ids.map(id => old.scripts.find(s => s.id === id)).filter(Boolean) } : old)
    },
    onSettled: refresh, onError: failed('Could not reorder playlist'),
  })
  const createPlaylistMut = useMutation({
    mutationFn: name => funscriptsApi.playlists.create({ name }),
    onSuccess: response => {
      setShowCreate(false)
      const created = response?.data
      if (created?.id) {
        setSelectedPlaylistId(created.id)
        if (pendingPlaylistScript) addToPlaylistMut.mutate({ playlistId: created.id, scriptId: pendingPlaylistScript })
      }
      setPendingPlaylistScript(null)
      refresh()
    },
    onError: failed('Could not create playlist'),
  })
  const renamePlaylistMut = useMutation({ mutationFn: ({ id, name }) => funscriptsApi.playlists.update(id, { name }), onSuccess: refresh, onError: failed('Could not rename playlist') })
  const deletePlaylistMut = useMutation({
    mutationFn: id => funscriptsApi.playlists.delete(id),
    onSuccess: (_, id) => {
      if (selectedPlaylistId === id) {
        const next = playlists.find(p => p.id !== id)
        setSelectedPlaylistId(next?.id ?? null)
        if (!next) setTab('all')
      }
      qc.removeQueries({ queryKey: ['funscript-playlist', id] })
      refresh()
      toast.success(t('Script playlist deleted'))
    },
    onError: failed('Could not delete script playlist'),
  })

  const filtered = useMemo(() => {
    const matching = filterScripts(scripts, { tab, search, tagSearch, filters })
    if (tab === 'duplicates') {
      return [...matching].sort((a, b) => String(a.content_hash).localeCompare(String(b.content_hash)) || a.title.localeCompare(b.title))
    }
    return sortScripts(matching, sort, sortDirection)
  }, [scripts, tab, search, tagSearch, filters, sort, sortDirection])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const filterKey = `${tab}|${search}|${tagSearch}|${sort}|${sortDirection}|${JSON.stringify(filters)}`
  useEffect(() => { setPage(1) }, [filterKey])
  useEffect(() => { if (page > pageCount) setPage(pageCount) }, [page, pageCount])
  const counts = useMemo(() => ({
    favorites: scripts.filter(s => s.favorite).length,
    repair: scripts.filter(s => s.health_status !== 'healthy' || !s.image_id).length,
    duplicates: scripts.filter(s => s.duplicateCount > 1).length,
  }), [scripts])

  const reportPlay = result => {
    if (!result) toast.error(t(player.getState().error || 'Could not play this script'))
  }
  const playScript = useCallback(async script => { setSelectedId(script.id); reportPlay(await player.getState().playScript(script)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const queueScript = useCallback(script => {
    const added = player.getState().addToQueue(script)
    toast.success(t(added ? 'Added to queue' : 'Already in the queue'))
  }, [player, t])
  const playWithVideo = async script => {
    const video = script.sourceVideo
    if (!video) return
    try {
      if (!video.is_active) await imagesApi.setActiveFunscript(video.id, { funscript_id: script.id })
    } catch (error) { failed('Could not switch the video to this script')(error); return }
    navigate(`/galleries/${video.gallery_id}?openImage=${video.id}`)
  }
  const changeSort = useCallback(nextKey => {
    setSortDirection(current => sort === nextKey ? (current === 'asc' ? 'desc' : 'asc') : (DEFAULT_SORT_DIRECTIONS[nextKey] || (TEXT_SORTS.has(nextKey) ? 'asc' : 'desc')))
    setSort(nextKey)
  }, [sort])
  const sortLabelMap = useMemo(() => Object.fromEntries(SORTS.map(([key, label]) => [key, key === sort ? `${t(label)} ${sortDirection === 'asc' ? '↑' : '↓'}` : label])), [sort, sortDirection, t])
  const openTagEditor = script => { setTagTargetId(script.id); setTagDraft('') }
  const submitTag = event => { event.preventDefault(); if (tagTargetId && tagDraft.trim()) addTagMut.mutate({ id: tagTargetId, tag: tagDraft.trim() }) }
  const closeTag = () => { setTagTargetId(null); setTagDraft('') }
  const tagEditorFor = script => tagTargetId === script.id
    ? <InlineTagEditor script={script} draft={tagDraft} setDraft={setTagDraft} onSubmit={submitTag} onClose={closeTag} availableTags={availableTags} /> : null
  const rowProps = (script, extra = {}) => ({
    selected: selectedId === script.id,
    onSelect: s => setSelectedId(s.id),
    onPlay: playScript,
    onQueue: queueScript,
    onFavorite: s => updateMut.mutate({ id: s.id, data: { is_favorite: !s.favorite } }),
    onAddTag: openTagEditor,
    children: tagTargetId === script.id && selectedId !== script.id ?<div className="fs-row-inline-anchor" onClick={event => event.stopPropagation()}>{tagEditorFor(script)}</div> : null,
    ...extra,
  })
  const activePlaylist = playlists.find(p => p.id === selectedPlaylistId)
  const playPlaylist = async shuffle => {
    const items = shuffle ? [...playlistScripts].sort(() => Math.random() - 0.5) : playlistScripts
    reportPlay(await player.getState().playList(items.filter(s => s.health_status !== 'missing')))
  }
  const deletePlaylist = playlist => {
    if (window.confirm(t('Delete "{name}"? This cannot be undone.', { name: playlist.name }))) deletePlaylistMut.mutate(playlist.id)
  }
  const statusPill = summary.ready != null
    ? [t('{count} ready', { count: summary.ready }), summary.unlinked ? t('{count} without video', { count: summary.unlinked }) : null, summary.missing ? t('{count} missing', { count: summary.missing }) : null].filter(Boolean).join(' · ')
    : t('Waiting for repository analysis')
  const noScriptsYet = !isLoading && !isError && scripts.length === 0
  const TabButton = ({ id, icon, label, count }) => <button className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{icon}<LocalizedText text={label} />{count ? <b className="fs-tab-count">{count}</b> : null}</button>

  return <div className="fs-page">
    <header className="fs-page-header">
      <div><h1><LocalizedText text="Funscripts" /></h1><p><LocalizedText text="Your script collection" /> <span>·</span> {t('{count} scripts', { count: scripts.length })}</p></div>
      <div className="fs-header-actions">
        <button className="fs-analyze-button" onClick={() => analyzeMut.mutate()} disabled={analyzeMut.isPending} title={t('Find new scripts, link repository scripts to videos with the same name, and refresh changed files')}>
          <RefreshCw size={17} className={analyzeMut.isPending ? 'fs-spin' : ''} /> {t(analyzeMut.isPending ? 'Analyzing…' : 'Analyze repository')}
        </button>
        <span className="fs-health-pill"><i /> {statusPill}</span>
      </div>
    </header>
    <div className="fs-layout">
      <main className="fs-main">
        <section className="fs-toolbar">
          <div className="fs-toolbar-top">
            <label className="fs-search"><Search size={19} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Search scripts, creators, videos…')} aria-label={t('Search scripts')} /></label>
            <label className="fs-search fs-tag-search"><Tag size={18} /><input value={tagSearch} onChange={e => setTagSearch(e.target.value)} placeholder={t('Search by tag…')} aria-label={t('Search by tag…')} /></label>
            <div className="fs-tabs">
              <TabButton id="all" label="All scripts" />
              <TabButton id="favorites" icon={<Heart size={15} />} label="Favorites" count={counts.favorites} />
              <TabButton id="repair" icon={<AlertTriangle size={15} />} label="Needs a video" count={counts.repair} />
              <TabButton id="duplicates" icon={<Copy size={15} />} label="Duplicates" count={counts.duplicates} />
              <TabButton id="playlists" icon={<ListMusic size={15} />} label="Playlists" />
            </div>
          </div>
          {tab !== 'playlists' && <div className="fs-filters"><SlidersHorizontal size={18} className="fs-filter-icon" />
            {Object.entries(FILTERS).map(([key, options]) => <DropdownSelect key={key} id={`filter-${key}`} value={filters[key] || options[0]} options={options} onChange={option => setFilters(current => ({ ...current, [key]: option }))} />)}
            {Object.values(filters).some((value, index) => value && value !== Object.values(FILTERS)[index]?.[0]) && <button type="button" className="fs-clear-filters" onClick={() => setFilters({})}>{t('Clear filters')}</button>}
            {tab !== 'duplicates' && <DropdownSelect id="sort-scripts" value={sort} options={SORTS.map(([value]) => value)} onChange={changeSort} prefix="Sort: " labelMap={sortLabelMap} />}
          </div>}
        </section>
        {tab === 'playlists'
          ? <ScriptPlaylistView playlist={activePlaylist} scripts={playlistScripts}
              rowProps={script => rowProps(script, { onRemove: s => removeFromPlaylistMut.mutate({ playlistId: selectedPlaylistId, scriptId: s.id }) })}
              onReorder={ids => reorderMut.mutate({ playlistId: selectedPlaylistId, ids })}
              onPlayAll={playPlaylist} onNew={() => setShowCreate(true)} />
          : <>
            {tab === 'repair' && <div className="fs-tab-note">{t('Scripts with no linked video, or whose file went missing. Select one to link it to a video or forget a missing entry.')}</div>}
            {tab === 'duplicates' && <div className="fs-tab-note">{t('Identical files kept in more than one place, grouped together. Select one to see where the copies are.')}</div>}
            <ListHead sort={sort} direction={sortDirection} onSort={changeSort} sortable={tab !== 'duplicates'} />
            <div className="fs-script-list">
              {isLoading ? <div className="fs-loading"><LoaderCircle className="fs-spin" /> <LocalizedText text="Loading scripts…" /></div>
                : isError ? <div className="fs-loading"><LocalizedText text="Could not load scripts. Try Analyze repository after checking Settings." /></div>
                : filtered.length ? visible.map(script => <ScriptRow key={script.id} script={script} {...rowProps(script)} />)
                : <div className="fs-loading">{t(noScriptsYet ? 'No scripts are indexed yet. Use Analyze repository after configuring the repository in Settings.' : 'No scripts match these filters.')}</div>}
            </div>
            {filtered.length > PAGE_SIZE && <div className="fs-pagination">
              <button onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1}><LocalizedText text="Previous" /></button>
              <span>{t('Page {page} of {pages} · {start}–{end} of {count} scripts', { page, pages: pageCount, start: ((page - 1) * PAGE_SIZE) + 1, end: Math.min(page * PAGE_SIZE, filtered.length), count: filtered.length })}</span>
              <button onClick={() => setPage(value => Math.min(pageCount, value + 1))} disabled={page >= pageCount}><LocalizedText text="Next" /></button>
            </div>}
          </>}
      </main>
      <ScriptSidebar playlists={playlists} selectedPlaylistId={tab === 'playlists' ? selectedPlaylistId : null}
        onSelectPlaylist={playlist => { setTab('playlists'); setSelectedPlaylistId(playlist.id) }}
        onRenamePlaylist={(playlist, name) => renamePlaylistMut.mutate({ id: playlist.id, name })}
        onDeletePlaylist={deletePlaylist} deleting={deletePlaylistMut.isPending}
        showCreate={showCreate} setShowCreate={setShowCreate} onCreatePlaylist={name => createPlaylistMut.mutate(name)}
        queue={queue} currentId={currentScript?.id}
        onPlayQueued={async item => reportPlay(await player.getState().playScript(item))}
        onRemoveQueued={id => player.getState().removeFromQueue(id)}
        onMoveQueued={(from, to) => player.getState().moveInQueue(from, to)}
        onClearQueue={() => player.getState().clearQueue()} />
      <ScriptInspector script={selected} duplicates={duplicates}
        onPlay={playScript} onPlayWithVideo={playWithVideo}
        onFavorite={s => updateMut.mutate({ id: s.id, data: { is_favorite: !s.favorite } })}
        onRate={(s, rating) => updateMut.mutate({ id: s.id, data: { rating } })}
        onSaveNotes={(s, notes) => updateMut.mutate({ id: s.id, data: { notes } })}
        tagEditor={selected ? tagEditorFor(selected) : null}
        onAddTag={openTagEditor}
        onRemoveTag={(s, tag) => removeTagMut.mutate({ id: s.id, tagId: tag.id })}
        playlistChooser={selected && <>
          <button type="button" className="fs-secondary-action" onClick={() => playlists.length ? setChooserFor(chooserFor === selected.id ? null : selected.id) : (setPendingPlaylistScript(selected.id), setShowCreate(true))}><Plus size={17} /> <LocalizedText text="Add to playlist" /></button>
          {chooserFor === selected.id && <InlinePlaylistChooser script={selected} playlists={playlists}
            onAdd={(playlistId, scriptId) => addToPlaylistMut.mutate({ playlistId, scriptId })}
            onClose={() => setChooserFor(null)}
            onCreate={() => { setPendingPlaylistScript(selected.id); setChooserFor(null); setShowCreate(true) }} />}
        </>}
        onLinkVideo={(s, imageId) => linkMut.mutate({ id: s.id, imageId })} linkBusy={linkMut.isPending}
        onUnlinkVideo={s => unlinkMut.mutate(s.id)}
        onForget={s => { if (window.confirm(t('Forget this missing script? Its rating, tags and playlist entries go with it.'))) forgetMut.mutate(s.id) }}
        onSelect={s => setSelectedId(s.id)} />
    </div>
  </div>
}
