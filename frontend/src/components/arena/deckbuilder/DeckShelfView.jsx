import { Plus } from 'lucide-react'
import { useT } from '../../../i18n'
import { DeckBox, coverCard } from '../hub/DeckBox'

// Step one of the deck builder: every deck as a box, plus a new one.
export default function DeckShelfView({ decks, byId, onOpen, onNew }) {
  const t = useT()
  return (
    <section className="db-shelf">
      <h3 className="ah-h">{t('Your decks')}</h3>
      <div className="db-shelf-grid">
        <button type="button" className="ah-deckbox tall new" onClick={onNew}>
          <span className="cover"><Plus size={40} /><span className="plate"><strong>{t('New deck')}</strong><small>{t('Pick a Leader first')}</small></span></span>
        </button>
        {decks.map(d => (
          <DeckBox key={d.id} deck={d} leader={byId[d.leader_card_id]} cover={coverCard(d, byId)} allowInvalid onClick={() => onOpen(d)} />
        ))}
      </div>
    </section>
  )
}
