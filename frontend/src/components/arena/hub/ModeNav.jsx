import { Crown, Flame, History as HistoryIcon, Layers, Shuffle, Swords } from 'lucide-react'
import { useT } from '../../../i18n'

export const MODES = [
  { id: 'quick', label: 'Quick match', note: 'Spin for a girl', icon: Shuffle, tone: '#ff4d6d' },
  { id: 'run', label: 'Edge Run', note: 'Edge for points', icon: Flame, tone: '#ff9e3d' },
  { id: 'ranked', label: 'Ranked', note: 'Fight for the crown', icon: Crown, tone: '#e8c46a' },
  { id: 'custom', label: 'Custom match', note: 'Pick who you fight', icon: Swords, tone: '#ff7ab8' },
  { id: 'decks', label: 'Decks', note: 'Build your deck', icon: Layers, tone: '#7ab8ff' },
  { id: 'history', label: 'History', note: 'Who broke who', icon: HistoryIcon, tone: '#b39cff' },
]

// Mode plates instead of thin tabs: icon, name and a short line each.
export default function ModeNav({ mode, onChange, counts = {} }) {
  const t = useT()
  return (
    <nav className="ah-modes" aria-label={t('Arena modes')}>
      {MODES.map(({ id, label, note, icon: Icon, tone }) => (
        <button key={id} type="button" className={`m-${id} ${mode === id ? 'on' : ''}`} style={{ '--tone': tone }}
          onClick={() => onChange(id)} aria-current={mode === id ? 'page' : undefined}>
          <span className="gem"><Icon size={22} /></span>
          <span className="txt">
            <b>{t(label)}</b>
            <small>{counts[id] != null ? counts[id] : t(note)}</small>
          </span>
        </button>
      ))}
    </nav>
  )
}
