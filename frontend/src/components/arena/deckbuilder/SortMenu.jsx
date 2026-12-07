import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDownUp, Check } from 'lucide-react'
import { useT } from '../../../i18n'

export const SORTS = [
  { id: 'cost', label: 'Cost' }, { id: 'gooned', label: 'Most gooned' }, { id: 'rarity', label: 'Rarity' },
  { id: 'name', label: 'Name' }, { id: 'newest', label: 'Newest' },
]

// Themed dropdown (no native select): portaled to <body> because the page
// container is transformed, placed from the trigger, closes on outside click and scroll.
export default function SortMenu({ value, onChange }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const button = useRef(null)
  const menu = useRef(null)
  useLayoutEffect(() => {
    if (!open || !button.current) return
    const r = button.current.getBoundingClientRect()
    setPos({ left: r.left, top: r.bottom + 6, width: Math.max(r.width, 200) })
  }, [open])
  useEffect(() => {
    if (!open) return undefined
    const away = e => { if (!button.current?.contains(e.target) && !menu.current?.contains(e.target)) setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('mousedown', away)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [open])
  const current = SORTS.find(s => s.id === value) || SORTS[0]
  return (
    <>
      <button ref={button} type="button" className={`db-sort ${open ? 'on' : ''}`} onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open}>
        <ArrowDownUp size={17} /> {t(current.label)}
      </button>
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div ref={menu} className="db-sort-menu" role="listbox" style={{ left: pos.left, top: pos.top, minWidth: pos.width }}
              initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.14 }}>
              {SORTS.map(s => (
                <button key={s.id} type="button" role="option" aria-selected={s.id === value} className={s.id === value ? 'on' : ''}
                  onClick={() => { onChange(s.id); setOpen(false) }}>
                  {t(s.label)} {s.id === value && <Check size={16} />}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
