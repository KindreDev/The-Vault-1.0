import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useT } from '../../../i18n'
import { useVaultStore } from '../../../store/vault'

// Hides the Vault's main menu while on the Arena page for a bigger board.
export default function FocusToggle() {
  const t = useT()
  const focus = useVaultStore(s => s.arenaFocus)
  const setFocus = useVaultStore(s => s.setArenaFocus)
  return (
    <button type="button" className="arena-icon-btn" onClick={() => setFocus(!focus)}
      data-tip={focus ? t('Show the Vault menu') : t('Hide the Vault menu')} aria-label={focus ? t('Show the Vault menu') : t('Hide the Vault menu')}>
      {focus ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
    </button>
  )
}
