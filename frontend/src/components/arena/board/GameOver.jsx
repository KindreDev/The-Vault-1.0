import { motion } from 'framer-motion'
import { useT } from '../../../i18n'

// The one game-over screen (battle and Edge Run): a Dark Souls style band
// across the lower board with a single word title, and everything else
// (stats, rewards, punishment, buttons) in one row under it. The stage stays
// visible above it, so the finish or the punishment keeps playing.
export default function GameOver({ won, title, children }) {
  const t = useT()
  return (
    <motion.div className={`arena-gameover ${won ? 'won' : 'lost'}`}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.9 }}>
      <motion.h1 initial={{ scale: 1.2, letterSpacing: '0.45em' }} animate={{ scale: 1, letterSpacing: '0.16em' }}
        transition={{ duration: 1.5, ease: 'easeOut' }}>
        {t(title)}
      </motion.h1>
      <div className="row">{children}</div>
    </motion.div>
  )
}
