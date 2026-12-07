import { useEffect, useRef, useState } from 'react'
import TCGV2CardFace from '../../tcg-v2/TCGV2CardFace'

// A card face that only mounts once it scrolls near view (each face pulls in
// its art and mask layers). Until then: a card-back placeholder of the same size.
// Once mounted it stays, so scrolling back doesn't reload it.
export default function LazyFace({ face, width }) {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (shown) return undefined
    const el = ref.current
    if (!el) return undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setShown(true); observer.disconnect() }
    }, { rootMargin: '250px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [shown])
  if (shown) return <TCGV2CardFace card={face} width={width} disablePointerTilt />
  return <span ref={ref} className="db-face-ph" style={{ width, height: Math.round(width * 1.5) }} />
}
