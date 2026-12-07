import { useEffect, useState } from 'react'
import { Cpu, OctagonX, SlidersHorizontal, X } from 'lucide-react'
import { useT } from '../../../i18n'
import { bindingToDisplay } from '../../../lib/hotkeys'
import { useDeviceStore } from '../../../store/deviceStore'
import { useVaultStore } from '../../../store/vault'
import ModalLayer from '../../ModalLayer'
import ArenaDeviceSetup from '../ArenaDeviceSetup'

const PROVIDER_LABEL = { intiface: 'Intiface', handy: 'The Handy', serial: 'SR1 / serial' }

// The device as one status line before a match; the full check opens on demand.
export default function DeviceChip({ ceiling = 1 }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const status = useDeviceStore(s => s.status)
  const provider = useDeviceStore(s => s.provider)
  const stopKey = useVaultStore(s => s.hotkeys?.device_stop)
  const connected = status === 'connected'
  useEffect(() => {
    if (!open) return undefined
    const key = e => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open])
  return (
    <>
      <button type="button" className={`ah-devchip ${connected ? 'on' : 'off'}`} onClick={() => setOpen(true)}>
        <span className="gem"><Cpu size={18} /></span>
        <span className="txt">
          <b>{connected ? PROVIDER_LABEL[provider] || provider : t('No device')}</b>
          <small>{connected ? t('Up to {n}% speed', { n: Math.round(ceiling * 100) }) : t('Screen only')}</small>
        </span>
        {connected && stopKey && <span className="stop" data-tip={t('Emergency stop')}><OctagonX size={16} /> {bindingToDisplay(stopKey)}</span>}
        <SlidersHorizontal size={18} className="cog" />
      </button>
      {open && (
        <ModalLayer>
          <div className="arena-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false) }}>
            <div className="arena-modal arena-root ah-devmodal" role="dialog" aria-modal="true">
              <header>
                <h2>{t('Device')}</h2>
                <button type="button" className="arena-icon-btn" onClick={() => setOpen(false)} aria-label={t('Close')}><X size={18} /></button>
              </header>
              <ArenaDeviceSetup compact ceiling={ceiling} />
            </div>
          </div>
        </ModalLayer>
      )}
    </>
  )
}
