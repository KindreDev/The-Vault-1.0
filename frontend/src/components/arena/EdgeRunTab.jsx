import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Flame, Trophy } from 'lucide-react'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import { DeckShelf } from './hub/DeckBox'
import DeviceChip from './hub/DeviceChip'

// Edge Run hub (rules §7): painted banner with your best scores, then deck,
// voice and Start. The rules live in How to play.
export default function EdgeRunTab({ decks, collection = [], starting, onStart, onEditDecks }) {
  const t = useT()
  const playable = decks.filter(d => d.validation.valid)
  const [deckId, setDeckId] = useState(null)
  const [voice, setVoice] = useState(() => { try { return localStorage.getItem('vault_arena_run_voice') || 'erika' } catch { return 'erika' } })
  const best = useQuery({ queryKey: ['arena-run-best'], queryFn: () => arenaApi.runBest().then(r => r.data) })
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  const chosen = playable.find(d => d.id === deckId) ? deckId : playable[0]?.id
  const pickVoice = v => { setVoice(v); try { localStorage.setItem('vault_arena_run_voice', v) } catch { /* private */ } }
  const scores = (best.data || []).filter(b => b.best > 0).sort((a, b) => b.best - a.best)
  const extras = Object.fromEntries(scores.map(b => [b.deck_id, t('Best {n}', { n: b.best })]))
  return (
    <div className="ah-run">
      <section className="ah-run-hero">
        <div className="title">
          <Flame size={46} />
          <h2>{t('Edge Run')}</h2>
        </div>
        <div className="best">
          <h3><Trophy size={18} /> {t('Best scores')}</h3>
          {scores.slice(0, 5).map((b, i) => (
            <div key={b.deck_id} className={`p${i + 1}`}>
              <span className="pos">{i + 1}</span><span className="name">{b.name}</span><b>{b.best}</b>
            </div>
          ))}
          {!scores.length && <span className="none">{t('No finished runs yet.')}</span>}
        </div>
      </section>
      <div className="ah-run-body">
        <section className="ah-panel">
          <h3 className="ah-h">{t('Your deck')}</h3>
          <DeckShelf decks={playable} byId={byId} value={chosen} onChange={setDeckId} onEditDecks={onEditDecks} extras={extras} compact />
        </section>
        <aside className="ah-panel ah-run-go">
          <h3 className="ah-h">{t('Voice')}</h3>
          <div className="ah-seg big">
            <button type="button" className={voice === 'erika' ? 'on' : ''} onClick={() => pickVoice('erika')}>{t('Erika')}</button>
            <button type="button" className={voice === 'leader' ? 'on' : ''} onClick={() => pickVoice('leader')}>{t("The deck's Leader")}</button>
          </div>
          <DeviceChip ceiling={1} />
          <button type="button" className="ah-fight" disabled={!chosen || starting} onClick={() => onStart(chosen, voice)}>
            <Flame size={24} /> {starting ? t('Shuffling…') : t('Start the run')}
          </button>
        </aside>
      </div>
    </div>
  )
}
