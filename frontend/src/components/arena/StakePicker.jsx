import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Minus, Plus } from 'lucide-react'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import { cardLabel } from './cardNames'
import { cardArt } from './hub/media'

const MAX_STAKE = 10
const ROLE_LABEL = { leader: 'Leader', scene: 'Scene', gallery: 'Gallery', cosplay: 'Cosplay', collab: 'Collab', hof: 'HOF', bond: 'Bond' }

// Rules §6.15: optional stakes. She matches card for card, rarity for rarity.
export default function StakePicker({ opponentId, deckId, collection, value, onChange, required = null }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState(null)
  const picked = value.cards
  const counts = useMemo(() => picked.reduce((m, id) => ({ ...m, [id]: (m[id] || 0) + 1 }), {}), [picked])
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return collection
      .filter(c => !required || required.includes(c.rarity))
      .filter(c => !q || `${c.face?.display_name || ''} ${cardLabel(c, c.face)}`.toLowerCase().includes(q))
      .slice(0, 60)
  }, [collection, query, required])

  useEffect(() => {
    if (value.allIn || !picked.length) { setPreview(null); setError(null); return undefined }
    let alive = true
    const timer = setTimeout(() => {
      arenaApi.stakePreview({ opponent_id: opponentId, card_ids: picked, deck_id: deckId })
        .then(({ data }) => { if (alive) { setPreview(data); setError(null) } })
        .catch(err => { if (alive) { setPreview(null); setError(err?.response?.data?.detail || t('She can’t match this stake')) } })
    }, 350)
    return () => { alive = false; clearTimeout(timer) }
  }, [picked, value.allIn, opponentId, deckId, t])

  const add = id => {
    if (picked.length >= MAX_STAKE || (counts[id] || 0) >= (byId[id]?.owned || 0)) return
    onChange({ ...value, cards: [...picked, id] })
  }
  const remove = id => {
    const i = picked.lastIndexOf(id)
    if (i >= 0) onChange({ ...value, cards: picked.filter((_, k) => k !== i) })
  }

  return (
    <div className="arena-stakes">
      <span className="arena-warn"><AlertTriangle size={16} />
        {t('Permanent. A card you lose is gone from your collection, binders and stands (it can still be pulled from packs again).')}
      </span>
      {!required && (
        <button type="button" role="switch" aria-checked={value.allIn} className={`ah-toggle small ${value.allIn ? 'on' : ''}`}
          onClick={() => onChange({ cards: [], allIn: !value.allIn })}>
          <span className="switch"><i /></span>
          <span><b>{t('All-in')}</b><small>{t('Your whole deck against hers. Win = her entire deck + bonus credits.')}</small></span>
        </button>
      )}
      {required && <span className="arena-muted">{t('Stake the same rarities you lost: {list}', { list: required.join(', ') })}</span>}
      {!value.allIn && <>
        <div className="arena-stake-picked">
          {picked.length === 0 && <span className="arena-muted">{t('Nothing at stake yet.')}</span>}
          {Object.entries(counts).map(([id, n]) => (
            <button key={id} type="button" className="arena-chip" onClick={() => remove(Number(id))} data-tip={t('Remove')}>
              {cardLabel(byId[id], byId[id]?.face) || id} · {byId[id]?.rarity}{n > 1 ? ` ×${n}` : ''} <Minus size={12} />
            </button>
          ))}
        </div>
        <input className="arena-input ah-stake-search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search your cards')} />
        <div className="arena-stake-list">
          {list.map(c => (
            <button key={c.card_id} type="button" onClick={() => add(c.card_id)}
              disabled={picked.length >= MAX_STAKE || (counts[c.card_id] || 0) >= c.owned}>
              <img className="thumb" src={cardArt(c.face) || ''} alt="" loading="lazy" onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
              <span>{cardLabel(c, c.face) || c.card_id}{c.role !== 'leader' && c.face?.creator_name ? <small className="arena-muted"> · {c.face.creator_name}</small> : null}</span>
              <span className="arena-muted">{c.rarity} · {t(ROLE_LABEL[c.role] || c.role)} · {t('owned {n}', { n: c.owned })}</span>
              <Plus size={14} />
            </button>
          ))}
        </div>
        {error && <span className="arena-warn">{error}</span>}
        {preview?.her?.length > 0 && (
          <div className="arena-stake-her">
            <strong>{t('She puts up')}</strong>
            {preview.her.map(c => <span key={c.id} className="arena-chip">{c.display_name} · {c.print_rarity || c.rarity_class}</span>)}
          </div>
        )}
      </>}
    </div>
  )
}
