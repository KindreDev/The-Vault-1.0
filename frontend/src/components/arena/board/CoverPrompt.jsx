import { useEffect, useState } from 'react'
import { Shield, ShieldHalf } from 'lucide-react'
import { useT } from '../../../i18n'
import BoardCard, { cardTitle } from './BoardCard'

const AUTO_MS = 15000     // no pick in time = let it through, so her turn never hangs

// Her attack is about to land: throw one of your girls in front of it (Cover),
// play a Counter card from your hand, or let it through to you (rules §4.5, §4.6).
// Shows what each choice costs.
export default function CoverPrompt({ state, faces, busy, onCover }) {
  const t = useT()
  const pending = state.pending
  const [left, setLeft] = useState(Math.round(AUTO_MS / 1000))
  const patient = !!state.tutorial     // the tutorial waits while the coach explains
  useEffect(() => {
    if (patient) return undefined
    const started = Date.now()
    const id = setInterval(() => {
      const rest = Math.max(0, Math.ceil((AUTO_MS - (Date.now() - started)) / 1000))
      setLeft(rest)
      if (rest === 0) { clearInterval(id); onCover(null) }
    }, 250)
    return () => clearInterval(id)
    // one countdown per attack
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.n])
  const damage = (pending.hits || []).reduce((sum, h) => sum + h, 0)
  const attacker = state.cards[pending.uid]
  const coverOk = state.cover_ok !== false
  const counters = state.counters || []
  return (
    <div className="arena-cover">
      <div className="attacker">
        <BoardCard card={attacker} faces={faces} width={250} />
        <span className="dmg">−{damage}</span>
        <small>{cardTitle(attacker, faces)}</small>
      </div>
      <div className="mid">
        <strong>{coverOk ? <><ShieldHalf size={26} /> {t('Cover')}</> : <><Shield size={26} /> {t('Counter')}</>}</strong>
        <span className="arrow" aria-hidden="true" />
      </div>
      {coverOk && <div className="arena-cover-row">
        {state.player.field.map(slot => {
          const card = state.cards[slot.uid]
          // Her personality changes how much of the hit she feels (shy ×1.5, cold ×0.5).
          const taken = Math.max(1, Math.round(damage * (card.fluster || 1)))
          const stays = slot.composure > taken
          const through = Math.max(0, damage - Math.max(0, slot.composure))
          return (
            <button key={slot.uid} type="button" className={`arena-cover-pick ${stays ? 'stays' : 'falls'}`} disabled={busy}
              onClick={() => onCover(slot.uid)}>
              <BoardCard card={card} faces={faces} width={200} />
              <span data-tip={t('What Covering costs her Composure')}>
                {stays ? `−${taken} ${t('Composure')}` : through > 0 ? `${t('Flustered')} · ${t('{n} still hits you', { n: through })}` : t('Flustered')}
              </span>
            </button>
          )
        })}
      </div>}
      {counters.length > 0 && (
        <div className="arena-cover-row counters">
          {counters.map(uid => {
            const card = state.cards[uid]
            const girl = card.kind === 'performer'
            const block = (card.effects || []).find(e => e.id === 'counter')?.value ?? 50
            const through = Math.max(0, damage - (card.composure || 0))
            const what = !girl ? (block >= 100 ? t('Blocks all of it') : t('Blocks {n}%', { n: block }))
              : through > 0 ? `${t('Jumps in')} · ${t('{n} still hits you', { n: through })}` : t('Jumps in, takes the hit')
            return (
              <button key={uid} type="button" className="arena-cover-pick counter" disabled={busy} onClick={() => onCover(uid, true)}>
                <BoardCard card={card} faces={faces} width={200} />
                <span>{what} · {t('{n} energy', { n: card.cost })}</span>
              </button>
            )
          })}
        </div>
      )}
      <button type="button" className="arena-cover-skip" disabled={busy} onClick={() => onCover(null)}>
        {t('Let it hit me')} <em>−{damage}</em>{patient ? '' : <small>{left}s</small>}
      </button>
    </div>
  )
}
