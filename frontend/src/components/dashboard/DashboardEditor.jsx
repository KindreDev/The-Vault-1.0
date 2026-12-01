import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, EyeOff, LayoutGrid, Plus, RotateCcw, Check, X } from 'lucide-react'
import ModalLayer from '../ModalLayer'
import { useT } from '../../i18n'
import { SECTIONS } from './dashboardLayout'
import { RowsToggle } from './dashParts'

const iconBtn = 'flex items-center justify-center w-8 h-8 rounded-full cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed'
const iconBtnStyle = { background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.75)', border: '0.5px solid rgba(255,255,255,0.12)' }

// Wraps one Dashboard section. Outside edit mode it renders the section as is;
// in edit mode it adds a toolbar (move, rows, hide) and blocks clicks into the
// section so you don't open things while arranging.
export function EditableSection({ editing, id, entry, canUp, canDown, onMove, onRows, onHide, children }) {
  const t = useT()
  if (!editing) return children
  const def = SECTIONS[id]
  return (
    <div className="rounded-[14px] p-3 flex flex-col gap-3"
         style={{ border: '1px dashed color-mix(in srgb, var(--c-accent) 45%, transparent)', background: 'color-mix(in srgb, var(--c-accent) 4%, transparent)' }}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[16px] font-medium mr-auto" style={{ color: 'var(--c-accent-text)' }}>{t(def.label)}</span>
        {def.rows && <RowsToggle value={entry?.rows ?? 1} onChange={onRows} />}
        <button type="button" className={iconBtn} style={iconBtnStyle} disabled={!canUp} onClick={() => onMove(-1)} title={t('Move up')}>
          <ChevronUp size={16} />
        </button>
        <button type="button" className={iconBtn} style={iconBtnStyle} disabled={!canDown} onClick={() => onMove(1)} title={t('Move down')}>
          <ChevronDown size={16} />
        </button>
        <button type="button" className={iconBtn} style={iconBtnStyle} onClick={onHide} title={t('Hide')}>
          <EyeOff size={15} />
        </button>
      </div>
      <div style={{ pointerEvents: 'none', opacity: 0.85 }}>{children}</div>
    </div>
  )
}

export function EditBar({ onAdd, onReset, onDone }) {
  const t = useT()
  const btn = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[16px] cursor-pointer'
  // Reset wipes the whole layout, so it takes a second click within 4 seconds.
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const id = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(id)
  }, [armed])
  const reset = () => {
    if (!armed) { setArmed(true); return }
    setArmed(false)
    onReset()
  }
  return (
    <div className="flex items-center gap-2 flex-wrap rounded-[12px] px-4 py-3"
         style={{ background: 'color-mix(in srgb, var(--c-accent) 10%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 35%, transparent)' }}>
      <LayoutGrid size={16} style={{ color: 'var(--c-accent)' }} />
      <span className="text-[16px] font-medium mr-auto" style={{ color: 'var(--c-accent-text)' }}>{t('Editing dashboard')}</span>
      <button type="button" onClick={onAdd} className={btn}
              style={{ background: 'color-mix(in srgb, var(--c-accent) 22%, transparent)', color: 'var(--c-accent-text)' }}>
        <Plus size={15} /> {t('Add widgets')}
      </button>
      <button type="button" onClick={reset} className={btn}
              style={armed
                ? { background: 'color-mix(in srgb, var(--c-pink) 20%, transparent)', color: 'var(--c-pink-text)' }
                : { background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.6)' }}>
        <RotateCcw size={14} /> {armed ? t('Click again to reset') : t('Reset to default')}
      </button>
      <button type="button" onClick={onDone} className={btn}
              style={{ background: 'var(--c-accent)', color: '#fff' }}>
        <Check size={15} /> {t('Done')}
      </button>
    </div>
  )
}

const GROUPS = [
  { column: 'top',  label: 'Top' },
  { column: 'main', label: 'Main column' },
  { column: 'rail', label: 'Side column' },
]

// Every section with an on/off switch. Turning one on adds it to the end of
// its column; reorder it afterwards with its arrows.
export function AddWidgetsModal({ layout, onShow, onHide, onClose }) {
  const t = useT()
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <ModalLayer>
      <div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in backdrop-blur-md"
           style={{ background: 'rgba(0,0,0,0.6)' }} onMouseDown={onClose}>
        <div className="rounded-[16px] shadow-2xl animate-modal-pop flex flex-col max-h-[85vh] w-full max-w-2xl mx-4"
             style={{ background: '#181818', border: '0.5px solid color-mix(in srgb, var(--c-accent) 40%, transparent)' }}
             onMouseDown={e => e.stopPropagation()}>
          <div className="flex items-center justify-between px-6 py-4 border-b border-[rgba(255,255,255,0.06)] flex-shrink-0">
            <div className="flex items-center gap-2 text-[18px] font-medium text-white">
              <LayoutGrid size={18} color="var(--c-accent)" /> {t('Dashboard widgets')}
            </div>
            <button type="button" onMouseDown={onClose} className="text-[rgba(255,255,255,0.4)] hover:text-white cursor-pointer"><X size={18} /></button>
          </div>
          <div className="p-6 overflow-y-auto flex flex-col gap-6" style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.1) transparent' }}>
            {GROUPS.map(group => (
              <div key={group.column}>
                <div className="text-[16px] font-medium uppercase tracking-wider mb-2" style={{ color: 'rgba(255,255,255,0.45)' }}>{t(group.label)}</div>
                <div className="flex flex-col gap-1.5">
                  {layout[group.column].map(entry => {
                    const def = SECTIONS[entry.id]
                    return (
                      <button key={entry.id} type="button" onClick={() => (entry.on ? onHide(entry.id) : onShow(entry.id))}
                              className="flex items-center gap-3 px-3 py-2.5 rounded-[10px] text-left cursor-pointer transition-colors"
                              style={{ background: entry.on ? 'color-mix(in srgb, var(--c-accent) 10%, transparent)' : 'rgba(255,255,255,0.03)',
                                       border: `0.5px solid ${entry.on ? 'color-mix(in srgb, var(--c-accent) 35%, transparent)' : 'rgba(255,255,255,0.06)'}` }}>
                        <div className="flex-1 min-w-0">
                          <div className="text-[16px] font-medium" style={{ color: 'rgba(255,255,255,0.88)' }}>{t(def.label)}</div>
                          <div className="text-[16px] truncate" style={{ color: 'rgba(255,255,255,0.4)' }}>{t(def.desc)}</div>
                        </div>
                        <span className="relative flex-shrink-0 rounded-full transition-colors"
                              style={{ width: 40, height: 22, background: entry.on ? 'var(--c-accent)' : 'rgba(255,255,255,0.15)' }}>
                          <span className="absolute top-[3px] rounded-full bg-white transition-all"
                                style={{ width: 16, height: 16, left: entry.on ? 21 : 3 }} />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ModalLayer>
  )
}
