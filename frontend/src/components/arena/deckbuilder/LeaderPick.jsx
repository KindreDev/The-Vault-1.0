import { useState } from 'react'
import { ArrowLeft, Crown } from 'lucide-react'
import { useT } from '../../../i18n'
import TCGV2CardFace from '../../tcg-v2/TCGV2CardFace'
import { lightFace } from '../hub/media'

// New deck, step one: the Leader. Then Auto-build (her creator's cards first)
// or an empty deck. `swap` (changing a deck's Leader) skips the fill choice.
export default function LeaderPick({ leaders, current, swap = false, onPick, onBack }) {
  const t = useT()
  const [picked, setPicked] = useState(null)
  const sorted = [...leaders].sort((a, b) => b.cost - a.cost || (a.face?.display_name || '').localeCompare(b.face?.display_name || ''))
  return (
    <section className="db-leaders">
      <header>
        <button type="button" className="ah-btn" onClick={onBack}><ArrowLeft size={18} /> {t('Back')}</button>
        <h2>{swap ? t('Change the Leader') : t('Pick a Leader')}</h2>
      </header>
      {!sorted.length && <div className="arena-empty">{t('You own no Creator or Character cards yet. Those are the Leaders.')}</div>}
      <div className="db-leader-grid">
        {sorted.map(card => (
          <button key={card.card_id} type="button" className={`db-leader ${picked?.card_id === card.card_id || (!picked && current === card.card_id) ? 'on' : ''}`}
            onClick={() => (swap ? onPick(card, 'keep') : setPicked(card))}>
            <TCGV2CardFace card={lightFace(card.face)} width={170} />
            <span className="who"><Crown size={16} /> {card.face?.display_name}</span>
            {card.passive && <span className="style">{t(card.passive)}</span>}
          </button>
        ))}
      </div>
      {picked && !swap && (
        <div className="db-leader-bar">
          <span><b>{picked.face?.display_name}</b></span>
          <button type="button" className="ah-fight small gold" onClick={() => onPick(picked, 'fill')}
            data-tip={t('Builds 20 cards for you. You can change them after.')}>{t('Auto-build')}</button>
          <button type="button" className="ah-btn" onClick={() => onPick(picked, 'empty')}>{t('Empty deck')}</button>
        </div>
      )}
    </section>
  )
}
