import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { imagesApi } from '../../../lib/api'
import { deviceService } from '../../../services/device'
import { useDeviceStore } from '../../../store/deviceStore'
import { arenaDevice } from '../arenaDevice'

export function StageVideo({ file, onVideo, loop = true, onEnded }) {
  const ref = useRef(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return undefined
    // Play with sound; if the browser refuses unmuted autoplay, play muted.
    video.play().catch(() => { video.muted = true; void video.play().catch(() => {}) })
    onVideo?.(video)
    return () => onVideo?.(null)
  }, [file.id, onVideo])
  return <video ref={ref} src={file.url} poster={file.thumb} loop={loop} playsInline onEnded={onEnded} />
}

export function StageMedia({ file, onVideo, loop, onEnded }) {
  if (!file) return null
  if (file.is_video) return <StageVideo key={file.id} file={file} onVideo={onVideo} loop={loop} onEnded={onEnded} />
  return <img key={file.id} src={file.stage || file.url} alt="" draggable={false} />
}

// A funscripted video drives the device with its real script while it plays
// (Scripted Dare, the reward finish). The Arena loop takes the device back after.
export function useFunscriptVideo(file, video, onScript) {
  const connected = useDeviceStore(s => s.status === 'connected')
  const onScriptRef = useRef(onScript)
  onScriptRef.current = onScript
  useEffect(() => {
    if (!file?.has_funscript || !video || !connected) return undefined
    let cancelled = false
    let loaded = false
    imagesApi.getFunscript(file.id).then(({ data }) => {
      if (cancelled || !data?.actions?.length) return
      deviceService.loadFunscript(data, video)
      deviceService.takeFunscriptControl()
      loaded = true
      onScriptRef.current?.(true)
    }).catch(() => {})
    return () => {
      cancelled = true
      if (!loaded) return
      deviceService.releaseFunscriptControl()
      deviceService.unloadFunscript()
      arenaDevice.reclaim()
      onScriptRef.current?.(false)
    }
  }, [file?.id, file?.has_funscript, video, connected])
}

const SLOT_PAD = 10

function aspectOf(file) {
  if (file.width && file.height) return file.width / file.height
  return file.is_video ? 16 / 9 : 2 / 3
}

// The stage carousel, like flipping through a deck: the playing file large in
// the middle at its real aspect ratio, its neighbours smaller at the sides,
// sliding along as a chain plays. A single file gets the whole stage (a
// horizontal one spans it). Media always fits inside, never cropped.
export function StageCarousel({ files, index, onVideo, loop, onEnded }) {
  const ref = useRef(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const read = rect => setBox({ width: rect.width, height: rect.height })
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect))
    observer.observe(element)
    read(element.getBoundingClientRect())
    return () => observer.disconnect()
  }, [])
  const count = files.length
  const now = count ? ((index % count) + count) % count : 0
  const media = Math.max(0, box.height - SLOT_PAD * 2)
  const widest = count > 1 ? box.width * 0.6 : box.width
  const widths = files.map(file => Math.min(widest, media * aspectOf(file) + SLOT_PAD * 2))
  const before = widths.slice(0, now).reduce((sum, w) => sum + w, 0)
  const offset = box.width / 2 - before - (widths[now] || 0) / 2
  return (
    <div ref={ref} className="arena-carousel">
      <div className="track" style={{ transform: `translateX(${offset}px)` }}>
        {files.map((file, i) => {
          const distance = Math.abs(i - now)
          return (
            <div key={`${file.id}:${i}`} className={`slot ${i === now ? 'now' : ''}`} style={{ width: widths[i] }}>
              {i === now
                ? <StageMedia file={file} onVideo={onVideo} loop={loop} onEnded={onEnded} />
                : distance <= 2 && <img src={file.is_video ? file.thumb : (file.stage || file.url)} alt="" draggable={false} />}
            </div>
          )
        })}
      </div>
    </div>
  )
}
