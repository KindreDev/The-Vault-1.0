import React, { useEffect, useRef, Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import Layout from './components/layout/Layout'
import { gamiApi } from './lib/api'
import { useVaultStore } from './store/vault'
import { xpEvents } from './lib/xpEvents'
import queryClient from './lib/queryClient'
import SessionRecoveryModal from './components/SessionRecoveryModal'
import SessionEndPrompt from './components/SessionEndPrompt'
import ReleaseSurveyPrompt from './components/ReleaseSurveyPrompt'
import SerialPortPicker from './components/SerialPortPicker'
import { startSessionHeartbeat, stopSessionHeartbeat } from './lib/session'

// ── Route-level code splitting ────────────────────────────────────────────────
// Each page becomes its own chunk — only downloaded when first visited.

// Old page addresses now live inside the Progress and Tools hubs. Keep any
// query string so existing links (e.g. ?period=week) still work.
function MovedTo({ path }) {
  const location = useLocation()
  return <Navigate to={path + location.search + location.hash} replace />
}

const Dashboard     = lazy(() => import('./pages/Dashboard'))
const GalleryList   = lazy(() => import('./pages/GalleryList'))
const GalleryView   = lazy(() => import('./pages/GalleryView'))
const CreatorList   = lazy(() => import('./pages/CreatorList'))
const CreatorProfile = lazy(() => import('./pages/CreatorProfile'))
const ImageList     = lazy(() => import('./pages/ImageList'))
const VideoList     = lazy(() => import('./pages/VideoList'))
const Funscripts    = lazy(() => import('./pages/Funscripts'))
const Feed          = lazy(() => import('./pages/Feed'))
const Explore       = lazy(() => import('./pages/Explore'))
const MultiPanel    = lazy(() => import('./pages/MultiPanel'))
const DeviceControl = lazy(() => import('./pages/DeviceControl'))
const Collection    = lazy(() => import('./pages/TCGCollection'))
const TCGRoomModule = lazy(() => import('./pages/TCGRoomModule'))
const Arena         = lazy(() => import('./pages/Arena'))
const Profile       = lazy(() => import('./pages/Profile'))
const PlaylistView  = lazy(() => import('./pages/PlaylistView'))
// Named exports need a .then() shim
const Settings   = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })))
const XPHistory  = lazy(() => import('./pages/pages').then(m => ({ default: m.XPHistory })))
const Help       = lazy(() => import('./pages/Help'))
const ErikaAI    = lazy(() => import('./pages/ErikaAI'))
const ProgressHub = lazy(() => import('./pages/ProgressHub'))
const ToolsHub    = lazy(() => import('./pages/ToolsHub'))
const TaskQueue   = lazy(() => import('./pages/TaskQueue'))

export default function App() {
  const setProfile         = useVaultStore(s => s.setProfile)
  const setAccentColor     = useVaultStore(s => s.setAccentColor)
  const applyStoredPalette = useVaultStore(s => s.applyStoredPalette)
  const loginFiredRef      = useRef(false)
  const testOverlayRef     = useRef(false)   // set by URL param, consumed on first profile load

  // Apply saved palette immediately on mount
  useEffect(() => {
    applyStoredPalette()
  }, [])

  // F5 → reload. The exe runs in a PyWebView (WebView2) window that doesn't
  // reload on F5 by default. Handling it here (rather than injecting once from
  // Python) means the listener is part of every loaded document, so it survives
  // every reload. Harmless in browsers (they reload on F5 natively) and on
  // mobile (no F5 key). Ctrl+F5 is left alone for the WebView default.
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'F5' && !e.ctrlKey) {
        e.preventDefault()
        window.location.reload()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Dev shortcut: open /?_testlevelup=1 to preview the level-up overlay
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('_testlevelup')) {
      window.history.replaceState({}, '', window.location.pathname)
      testOverlayRef.current = true
    }
  }, [])

  // A session that survived a refresh is genuinely still running — restart its
  // heartbeat so the next launch can tell it apart from an abandoned one.
  useEffect(() => {
    if (useVaultStore.getState().sessionActive) startSessionHeartbeat()
    return () => stopSessionHeartbeat()
  }, [])

  // Level-up overlay — fires when the interceptor emits a level_up event
  useEffect(() => {
    return xpEvents.subscribe(({ xpEvt }) => {
      if (xpEvt?.level_up) {
        useVaultStore.getState().triggerLevelUp(xpEvt.level, xpEvt.title || '')
      }
    })
  }, [])

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: () => gamiApi.profile().then(r => r.data),
    staleTime: 5 * 60 * 1000,  // profile rarely changes — don't refetch on every route change
  })

  useEffect(() => {
    if (profile) {
      setProfile(profile)
      if (profile.theme_accent) setAccentColor(profile.theme_accent)
      if (!loginFiredRef.current) {
        loginFiredRef.current = true
        gamiApi.login()
      }
      // Fire overlay test if bat opened /?_testlevelup=1
      if (testOverlayRef.current) {
        testOverlayRef.current = false
        useVaultStore.getState().triggerLevelUp(
          (profile.level ?? 0) + 1,
          profile.level_title ?? 'Level Up!'
        )
      }
    }
  }, [profile])

  return (
    <>
    <SerialPortPicker />
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          {/* All routes are lazy — Suspense in Layout catches the loading state */}
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard"    element={<Dashboard />} />
          <Route path="feed"         element={<Feed />} />
          <Route path="explore"      element={<Explore />} />
          <Route path="galleries"    element={<GalleryList />} />
          <Route path="galleries/:id" element={<GalleryView />} />
          <Route path="images"       element={<ImageList />} />
          <Route path="videos"       element={<VideoList />} />
          <Route path="funscripts"   element={<Funscripts />} />
          <Route path="creators"     element={<CreatorList />} />
          <Route path="creators/:id" element={<CreatorProfile />} />
          <Route path="playlists"      element={<MultiPanel />} />
          <Route path="multi-panel"     element={<MultiPanel />} />
          <Route path="device-control"  element={<DeviceControl />} />
          <Route path="quests"       element={<MovedTo path="/progress/quests" />} />
          <Route path="stats"        element={<MovedTo path="/progress/stats" />} />
          <Route path="recap"        element={<MovedTo path="/progress/recap" />} />
          <Route path="xp-history"   element={<XPHistory />} />
          <Route path="settings"     element={<Settings />} />
          <Route path="collection"   element={<Collection />} />
          <Route path="collection/room" element={<TCGRoomModule />} />
          <Route path="arena"        element={<Arena />} />
          <Route path="profile"      element={<Profile />} />
          <Route path="playlists/:id"  element={<PlaylistView />} />
          <Route path="hall-of-fame"  element={<MovedTo path="/progress/hall-of-fame" />} />
          <Route path="tags"          element={<MovedTo path="/tools/tags" />} />
          <Route path="duplicates"    element={<MovedTo path="/tools/duplicates" />} />
          <Route path="task-queue"    element={<TaskQueue />} />
          <Route path="tools/task-queue" element={<MovedTo path="/task-queue" />} />
          <Route path="scan-log"      element={<MovedTo path="/tools/scan-log" />} />
          <Route path="console"       element={<MovedTo path="/tools/console" />} />
          <Route path="progress/:tab?" element={<ProgressHub />} />
          <Route path="tools/:tab?"    element={<ToolsHub />} />
          <Route path="help"          element={<Help />} />
          <Route path="erika"         element={<ErikaAI />} />
        </Route>
      </Routes>
      {/* Renders itself only when the last run left a session open. */}
      <SessionRecoveryModal />
      {/* Only under Settings → Session → "Ask me each time". */}
      <SessionEndPrompt />
      <ReleaseSurveyPrompt />
    </BrowserRouter>
    </>
  )
}
