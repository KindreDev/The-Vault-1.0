import React, { useEffect, Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import Sidebar from './Sidebar'
import XPToastLayer from '../gamification/XPToastLayer'
import LevelUpOverlay from '../LevelUpOverlay'
import ErrorBoundary from '../ErrorBoundary'
import CompanionBubble from '../companion/CompanionBubble'
import { useVaultStore, loadGlassBackground } from '../../store/vault'
import { useHotkeys } from '../../hooks/useHotkeys'
import { deviceService } from '../../services/device'
import { imagesApi } from '../../lib/api'
import FunscriptPlayerDock from '../FunscriptPlayerDock'
import ThemePackLayer from './ThemePackLayer'
import { useT } from '../../i18n'

export default function Layout() {
  const t = useT()
  const sessionActive          = useVaultStore(s => s.sessionActive)
  const showGoonBorder         = useVaultStore(s => s.showGoonBorder)
  const applyStoredPalette     = useVaultStore(s => s.applyStoredPalette)
  const palette                 = useVaultStore(s => s.palette)
  const glassBackgroundUrl      = useVaultStore(s => s.glassBackgroundUrl)
  const multiPanelFullscreen   = useVaultStore(s => s.multiPanelFullscreen)
  const arenaFocus             = useVaultStore(s => s.arenaFocus)
  const location = useLocation()

  // All user-configurable global hotkeys (Settings → Hotkeys)
  useHotkeys()

  // Apply saved palette on first mount so colors are correct immediately
  useEffect(() => {
    applyStoredPalette()
    loadGlassBackground()
  }, [])

  // Edge Mode reporting. The device service fires this whenever an edge lands;
  // wiring it here keeps the service free of API and store dependencies.
  useEffect(() => {
    deviceService.setEdgeReporter(() => {
      const s = useVaultStore.getState()
      const ids = s.getVisibleImageIds()
      imagesApi.logEdge(ids)
        .then(r => { if (r.data?.xp?.amount) s.addXpToast(`+${r.data.xp.amount} XP`) })
        .catch(() => {})
    })
    return () => deviceService.setEdgeReporter(null)
  }, [])

  // F11 — true OS-level fullscreen (hides taskbar + title bar)
  // In EXE mode (PyWebView) we call the native window API exposed via js_api.
  // In dev mode (browser) we fall back to the web Fullscreen API.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== 'F11') return
      e.preventDefault()
      if (window.pywebview?.api?.toggle_fullscreen) {
        window.pywebview.api.toggle_fullscreen()
      } else {
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {})
        } else {
          document.exitFullscreen().catch(() => {})
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Global image fade-in: mark images as loaded so they transition opacity 0→1
  useEffect(() => {
    function onImgLoad(e) {
      const img = e.target
      if (img.tagName === 'IMG' && !img.dataset.noFade) {
        img.classList.add('img-loaded')
      }
    }
    // Capture phase so we catch load from every nested img in the tree
    document.addEventListener('load', onImgLoad, true)
    // Mark already-cached images immediately
    const markCached = () => {
      document.querySelectorAll('img:not([data-no-fade])').forEach(img => {
        if (img.complete && img.naturalWidth > 0) img.classList.add('img-loaded')
      })
    }
    markCached()
    const t = setTimeout(markCached, 80) // catch late-mounting components
    // A cached thumb can finish loading before React attaches its <img> to the
    // page; that load event never reaches the document listener and the image
    // would stay invisible. Check every image as it is added instead.
    const watch = img => {
      if (img.dataset.noFade || img.classList.contains('img-loaded')) return
      if (img.complete && img.naturalWidth > 0) img.classList.add('img-loaded')
      else img.addEventListener('load', () => img.classList.add('img-loaded'), { once: true })
    }
    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue
          if (node.tagName === 'IMG') watch(node)
          else if (node.firstElementChild) node.querySelectorAll('img').forEach(watch)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      document.removeEventListener('load', onImgLoad, true)
      clearTimeout(t)
      observer.disconnect()
    }
  }, [])

  // Use the primary path segment to trigger animations when switching pages
  const pageKey = location.pathname.split('/')[1] || '/'

  // Playlists must not have a scrollable main — scroll events
  // need to reach the panels uninterrupted so wheel zoom works.
  const isPlaylistsPage = location.pathname.startsWith('/playlists') || location.pathname.startsWith('/multi-panel')

  return (
    <>
      {palette.id === 'glass' && glassBackgroundUrl && (
        <img
          className="vault-glass-backdrop"
          src={glassBackgroundUrl}
          alt=""
          aria-hidden="true"
          data-no-fade="true"
        />
      )}
      <div className="vault-app-shell flex h-screen overflow-hidden relative z-[1]" style={{ background: 'var(--c-bg)' }}>
      {!multiPanelFullscreen && !(arenaFocus && location.pathname.startsWith('/arena')) && <Sidebar />}
      <main className={`vault-main flex-1 min-w-0 bg-[var(--c-bg)] ${isPlaylistsPage ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        <ThemePackLayer />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={pageKey}
            initial={{ y: 10 }}
            animate={{ y: 0 }}
            exit={{ y: -6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="h-full min-h-full"
          >
            {/* ErrorBoundary: a JS crash in one page won't white-screen the app */}
            <ErrorBoundary>
              {/* Suspense catches lazy-loaded page chunks */}
              <Suspense fallback={
                <div className="flex items-center justify-center h-full" style={{ background: '#0e0e0e', minHeight: '100%' }}>
                  <div className="flex flex-col gap-3 items-center" style={{ opacity: 0.45, color: '#fff' }}>
                    <span style={{ letterSpacing: '.18em', fontSize: 13 }}>THE VAULT</span>
                    <strong style={{ fontSize: 18 }}>{t('Loading')}</strong>
                  </div>
                </div>
              }>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>
      <XPToastLayer />
      <LevelUpOverlay />
      {!location.pathname.startsWith('/arena') && <CompanionBubble />}
      {/* Independent funscript clock persists across route changes. It is a
          compact transport, never a second video player, and can collapse to
          a draggable edge tab without stopping device output. */}
      <FunscriptPlayerDock />

      {/* Neon goon-mode border — fixed overlay, pointer-events none */}
      {sessionActive && showGoonBorder && (
        <div className="fixed inset-0 z-[9998] goon-border" />
      )}
      </div>
    </>
  )
}
