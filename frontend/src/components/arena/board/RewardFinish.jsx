import { useCallback, useEffect, useState } from 'react'
import { useDeviceStore } from '../../../store/deviceStore'
import { StageCarousel, useFunscriptVideo } from './StageMedia'

const FINISH_PHOTO_MS = 6000

// Reward finish on the stage (rules §6.13): her best content, picked by the
// game. A funscripted video runs its real script on the device.
// `scripted` false (a punishment): the Arena device keeps driving, scripts stay off.
export default function RewardFinish({ files, onFile, onScript, scripted = true }) {
  const connected = useDeviceStore(s => s.status === 'connected')
  const [index, setIndex] = useState(0)
  const [video, setVideo] = useState(null)
  const file = files[index % files.length]
  const next = useCallback(() => setIndex(i => (i + 1) % files.length), [files.length])
  useEffect(() => { onFile?.(file) }, [file, onFile])
  useEffect(() => {
    if (!file || file.is_video) return undefined
    const timer = setTimeout(next, FINISH_PHOTO_MS)
    return () => clearTimeout(timer)
  }, [file, next])
  useFunscriptVideo(connected && scripted ? file : null, video, onScript)
  if (!file) return null
  return <StageCarousel files={files} index={index} onVideo={setVideo} loop={false} onEnded={next} />
}
