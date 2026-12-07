import { useEffect } from 'react'
import { motion } from 'framer-motion'
import { useT } from '../../../i18n'
import ModalLayer from '../../ModalLayer'

// A small Arena-styled yes/no question (unsaved deck changes and similar).
export default function ConfirmDialog({ title, body, confirm, cancel = 'Keep editing', danger, onConfirm, onCancel }) {
  const t = useT()
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onCancel])
  return (
    <ModalLayer>
      <div className="arena-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onCancel() }}>
        <motion.div className="ah-confirm arena-root" role="dialog" aria-modal="true"
          initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
          <h2>{t(title)}</h2>
          {body && <p>{t(body)}</p>}
          <div className="buttons">
            <button type="button" className="ah-btn ghost" onClick={onCancel}>{t(cancel)}</button>
            <button type="button" className={`ah-btn ${danger ? 'danger' : 'gold'}`} onClick={onConfirm} autoFocus>{t(confirm)}</button>
          </div>
        </motion.div>
      </div>
    </ModalLayer>
  )
}
