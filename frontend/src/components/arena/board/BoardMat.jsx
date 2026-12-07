import { useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useT } from '../../../i18n'
import BoardCard, { cardTitle } from './BoardCard'
import { FieldRow } from './Rows'

const ROW_GAP = 14
const BAR = 18          // Composure bar under each card
const MAX_CARD = 300

// The playmat in the middle of the board (rules §10.2): her girls in the top
// row, yours in the bottom row, as big as the space allows. Content playing on
// the stage covers this; her turn plays back on top of it one beat at a time.
export default function BoardMat({ state, faces, onHover, selected, onSelect, onTarget, beats, perfFx, bursts, youLunge = null, pickHer = null, pickYou = null }) {
  const t = useT()
  const ref = useRef(null)
  const [width, setWidth] = useState(140)
  const slots = state.field_slots || 4
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const read = ({ width: w, height: h }) => {
      const byHeight = ((h - ROW_GAP * 3 - 56) / 2 - BAR) / 1.5
      const byWidth = (w - ROW_GAP * (slots + 1)) / slots
      setWidth(Math.max(70, Math.floor(Math.min(MAX_CARD, byHeight, byWidth * 0.86))))
    }
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect))
    observer.observe(element)
    read(element.getBoundingClientRect())
    return () => observer.disconnect()
  }, [slots])
  const beat = beats[0]
  // Girls she summons stay hidden until their beat shows them.
  const hidden = new Set(beats.filter(b => b.kind === 'summon').map(b => b.uid))
  // Flustered girls keep their slot until they've burned away.
  const ghosts = side => bursts.filter(b => b.slot && b.who === side)
  const lunge = beat?.kind === 'attack' ? beat.uid : null
  return (
    <div ref={ref} className="arena-mat" style={{ '--slot-w': `${width}px` }}>
      <FieldRow side="her" state={state} faces={faces} onHover={onHover} selected={selected} onTarget={onTarget}
        width={width} hidden={hidden} perfFx={perfFx} lunge={lunge} pick={pickHer} ghosts={ghosts('her')} />
      <div className="arena-mat-line" />
      <FieldRow side="you" state={state} faces={faces} onHover={onHover} selected={selected} onSelect={onSelect}
        width={width} perfFx={perfFx} lunge={youLunge} pick={pickYou} ghosts={ghosts('player')} />
      <AnimatePresence>
        {beat?.kind === 'banner' && (
          <motion.div key={beat.id} className={`arena-beat-banner ${beat.who}`}
            initial={{ opacity: 0, x: beat.who === 'you' ? '-30%' : '30%' }} animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: beat.who === 'you' ? '30%' : '-30%' }} transition={{ duration: 0.35, ease: 'easeOut' }}>
            {t(beat.text)}
            {beat.round ? <small>{t('Round {n}', { n: beat.round })}</small> : null}
          </motion.div>
        )}
        {beat?.kind === 'summon' && state.cards[beat.uid] && (
          <motion.div key={beat.id} className="arena-beat-summon"
            initial={{ opacity: 0, y: -40, scale: 0.7 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 60, scale: 0.5 }}
            transition={{ type: 'spring', stiffness: 220, damping: 20 }}>
            <BoardCard card={state.cards[beat.uid]} faces={faces} width={Math.min(320, Math.round(width * 1.3))} />
            <span>{cardTitle(state.cards[beat.uid], faces)}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
