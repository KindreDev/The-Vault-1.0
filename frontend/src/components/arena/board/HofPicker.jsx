import { Crown, Sparkles, Timer, Users } from 'lucide-react'
import { useT } from '../../../i18n'

function printedText(t, printed = {}) {
  const parts = []
  if (printed.encore) parts.push(t('Encore: bring back your {n} best played cards', { n: printed.encore }))
  if (printed.steal) parts.push(t('Steal: take her strongest ongoing card'))
  if (printed.block_ongoing) parts.push(t('she can’t play ongoing cards next turn'))
  return parts.join(' · ')
}

// Rules §5.2–5.3: a HOF card picks its power when played.
export function HofPicker({ pending, busy, onPick }) {
  const t = useT()
  const meta = pending.hof || {}
  const options = new Set(pending.options || [])
  return (
    <div className="arena-picker">
      <strong><Crown size={16} /> {t('Hall of Fame power')} · {t('Crown Value {n}', { n: meta.crown_value ?? '?' })}</strong>
      <button type="button" className="arena-btn" disabled={busy} onClick={() => onPick('assist')}>
        <Users size={16} /> {t('Assist: she joins your side, hits now and on your next turns')}
      </button>
      <button type="button" className="arena-btn" disabled={busy} onClick={() => onPick('printed')}>
        <Sparkles size={16} /> {printedText(t, meta.printed)} · {t('half damage')}
      </button>
      {options.has('scripted') && (
        <button type="button" className="arena-btn" disabled={busy} onClick={() => onPick('scripted')}>
          <Timer size={16} /> {t('Scripted Dare: her video runs your device with its real script. Survive it for massive damage.')}
        </button>
      )}
      <span className="arena-muted">{t('Keep HOF cards in hand instead to Crown Clash her finisher or as a Last Stand.')}</span>
    </div>
  )
}

// Rules §5.2 Crown Clash: answer her climax window with a HOF card.
export function ClashPicker({ state, faces, busy, onClash, onClose }) {
  const t = useT()
  const need = state.pending?.boost
  const hofs = state.player.hand.filter(u => state.cards[u]?.role === 'hof')
  return (
    <div className="arena-taunts" role="menu" style={{ width: 380 }}>
      <strong style={{ padding: '2px 4px' }}>{need ? t('Her finisher is boosted: Crown Value {n}. You need more.', { n: need }) : t('Any HOF card cancels her finisher.')}</strong>
      {hofs.map(u => {
        const card = state.cards[u]
        const value = card.hof?.crown_value ?? 1
        const ok = !need || value > need
        const face = faces[String(card.card_id)]
        return (
          <button key={u} type="button" className="arena-btn" disabled={!ok || busy} onClick={() => { onClose(); onClash(u) }}>
            <b>{face?.display_name || t('HOF card')}</b>
            <span>{t('Crown Value {n}', { n: value })}{ok ? '' : ` · ${t('too weak')}`}</span>
          </button>
        )
      })}
    </div>
  )
}
