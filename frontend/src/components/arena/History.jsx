import { Coins, Droplets, Gift, Swords, Trophy, Waves } from 'lucide-react'
import { useT } from '../../i18n'
import { DIFF_LABEL, Skulls } from './hub/Difficulty'

const REASONS = {
  ko: 'KO', her_deck_out: 'She decked out', sudden_death: 'Sudden death', cum: 'You came',
  stamina: 'Your Stamina hit 0', deck_out: 'You decked out', surrender: 'Surrendered',
}

// Totals over every battle you ever played, not just the rows below.
function Totals({ totals }) {
  const t = useT()
  const { matches, won, edges, cums, credits } = totals
  const rate = matches ? Math.round((won / matches) * 100) : 0
  return (
    <div className="ah-totals">
      <div><Swords size={20} /><b>{matches}</b><small>{t('Matches')}</small></div>
      <div className="win"><Trophy size={20} /><b>{won}–{matches - won}</b><small>{t('Won–lost')}</small></div>
      <div><span className="ring" style={{ '--p': rate }}><b>{rate}%</b></span><small>{t('Win rate')}</small></div>
      <div><Waves size={20} /><b>{edges}</b><small>{t('Edges')}</small></div>
      <div className="cum"><Droplets size={20} /><b>{cums}</b><small>{t('Cums')}</small></div>
      <div className="gold"><Coins size={20} /><b>{credits.toLocaleString()}</b><small>{t('Credits won')}</small></div>
    </div>
  )
}

// Past matches, newest first, as result rows with her portrait.
export default function History({ data }) {
  const t = useT()
  const rows = data?.rows || []
  if (!rows.length) return <div className="arena-empty">{t('No fights yet.')}</div>
  return (
    <div className="ah-history">
      <Totals totals={data.totals} />
      <div className="ah-matches">
        {rows.map(r => {
          const won = r.status === 'won'
          return (
            <div key={r.id} className={`ah-match ${won ? 'won' : 'lost'}`}>
              <span className="result">{won ? t('Victory') : t('Defeat')}</span>
              <img src={`/api/creators/${r.opponent_id}/avatar-thumb?size=200`} alt="" loading="lazy" decoding="async"
                onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
              <div className="who">
                <strong>{r.opponent_name}</strong>
                <span>
                  <span data-tip={t(DIFF_LABEL[r.difficulty] || r.difficulty)}><Skulls id={r.difficulty} size={15} /></span>
                  {t(REASONS[r.reason] || 'Match over')}{r.round ? ` · ${t('Round {n}', { n: r.round })}` : ''}
                </span>
              </div>
              <div className="nums">
                <span className={r.edges ? 'lit' : ''}><Waves size={16} /> {r.edges === 1 ? t('1 edge') : t('{n} edges', { n: r.edges })}</span>
                <span className={r.cums ? 'lit cum' : ''}><Droplets size={16} /> {r.cums === 1 ? t('1 cum') : t('{n} cums', { n: r.cums })}</span>
              </div>
              <div className="loot">
                {won && r.credits != null && <span className="gold"><Coins size={16} /> +{r.credits}</span>}
                {won && r.card_name && <span><Gift size={16} /> {r.card_name}</span>}
                {r.stake_cards > 0 && <span className={won ? 'gold' : 'red'}>{t('{n} cards at stake', { n: r.stake_cards })}</span>}
              </div>
              <time>{r.ended_at ? new Date(`${r.ended_at}Z`).toLocaleString() : ''}</time>
            </div>
          )
        })}
      </div>
    </div>
  )
}
