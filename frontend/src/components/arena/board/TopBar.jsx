import { Crown, Droplets, Flame, Hand, Layers, MessageCircleHeart, Shield, ShieldHalf, SkipForward, Sparkles, Swords, Users, Volume2, VolumeX, Wind, Zap } from 'lucide-react'
import { useT } from '../../../i18n'
import { cardTitle } from './BoardCard'
import DevicePanel from './DevicePanel'

const SHOWN = 14

// One line per log entry: an icon, a short text, damage on the right.
export function logEntry(t, entry, cards, faces) {
  const name = entry.uid ? cardTitle(cards[entry.uid], faces) : ''
  switch (entry.kind) {
    case 'play': return [Layers, name || t('a card')]
    case 'hit': return [Swords, name || t('Attack'), entry.dmg ? `−${entry.dmg}` : null]
    case 'edge': return [Hand, t('Edge')]
    case 'cum': return [Droplets, t('Cum')]
    case 'end_turn': return [SkipForward, t('End turn')]
    case 'window': return [Flame, entry.who === 'her' ? t('Her climax') : t('Your climax')]
    case 'window_survived': return [Shield, t('Survived her climax')]
    case 'dare_failed': return [Zap, t('Dare failed')]
    case 'taunt': return [MessageCircleHeart, `${t(entry.taunt)}: ${t(entry.outcome)}`]
    case 'milk': return [Droplets, t('She milked you')]
    case 'hof': return [Crown, `${name}: ${t(entry.ability === 'assist' ? 'Assist' : entry.ability === 'scripted' ? 'Scripted Dare' : 'Power')}`]
    case 'clash': return [Crown, t('Crown Clash')]
    case 'clash_done': return [Crown, t('Clash over')]
    case 'last_stand': return [Shield, t('Last Stand')]
    case 'action': return [Sparkles, name || t('Action')]
    case 'summon': return [Users, `${name || t('A girl')} ${t('joins the board')}`]
    case 'attack': return [Swords, name || t('Attack')]
    case 'cover': return [ShieldHalf, `${name || t('A girl')} ${t('covers')}`]
    case 'counter': return [Shield, `${t('Counter')}: ${name || t('a card')}`]
    case 'flustered': return [Wind, `${name || t('A girl')} ${t('got flustered')}`]
    case 'result': return [Crown, entry.who === 'player' ? t('You won') : t('She won')]
    default: return [Sparkles, entry.kind]
  }
}

// The match log as a strip of icon chips, newest first; hover one for the full line.
export function LogStrip({ log, render }) {
  const t = useT()
  const rows = log.slice(-SHOWN).reverse()
  return (
    <div className="arena-logstrip" aria-label={t('Log')}>
      {rows.map((entry, i) => {
        const [Icon, text, value] = render(entry)
        return (
          <span key={log.length - i} className={`chip ${entry.who === 'her' ? 'her' : 'you'} ${value ? 'hit' : ''}`} data-tip={value ? `${text} ${value}` : text}>
            <Icon size={18} />{value && <b>{value}</b>}
          </span>
        )
      })}
    </div>
  )
}

// Top bar over the playmat: log strip, live device readout, sound and the round buttons.
export default function TopBar({ state, faces, sound, onToggleSound, extra, render }) {
  const t = useT()
  return (
    <div className="arena-topbar">
      <LogStrip log={state.log} render={render || (entry => logEntry(t, entry, state.cards, faces))} />
      <DevicePanel mini />
      {onToggleSound && (
        <button type="button" className="arena-icon-btn" onClick={onToggleSound} data-tip={sound ? t('Sound on') : t('Sound off')}
          aria-label={sound ? t('Turn Arena sound off') : t('Turn Arena sound on')}>
          {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
      )}
      {extra}
    </div>
  )
}
