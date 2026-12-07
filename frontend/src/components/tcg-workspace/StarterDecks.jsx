import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Coins, Crown, Layers, Settings2, Swords } from 'lucide-react'
import toast from 'react-hot-toast'
import { apiErrorMessage, tcgV2Api } from '../../lib/api'
import { useT } from '../../i18n'
import TCGV2CardFace from '../tcg-v2/TCGV2CardFace'
import { lightFace } from '../arena/hub/media'
import { PACK_WRAPPERS } from './shopCatalog'
import StarterPicker from './StarterPicker'
import './starter-shop.css'

// Shop tab: the up-to-3 Arena starter decks the player chose. Each is her
// lowest-rarity Leader + 20 Commons; the first purchase also saves the deck.
export default function StarterDecks({ onOpenedPacks, onBusyChange, onProgress }) {
  const t = useT()
  const qc = useQueryClient()
  const [picking, setPicking] = useState(false)
  const [buying, setBuying] = useState(null)
  // A purchase that failed mid-flight keeps its id, so a retry can't charge twice.
  const pendingIds = useRef({})
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['tcg-v2-starters'], queryFn: () => tcgV2Api.starters().then(r => r.data) })
  const starters = data?.starters || []
  const credits = Number(data?.vault_credits || 0)

  async function buy(starter) {
    if (buying) return
    const requestId = pendingIds.current[starter.creator_id] || crypto.randomUUID()
    pendingIds.current[starter.creator_id] = requestId
    setBuying(starter.creator_id)
    onBusyChange?.(true)
    onProgress?.(t('Preparing {name}', { name: t('{name} Starter Deck', { name: starter.name }) }))
    try {
      const { data: result } = await tcgV2Api.buyStarter(starter.creator_id, requestId)
      delete pendingIds.current[starter.creator_id]
      toast.success(result.deck_saved
        ? t('Starter deck bought. Saved as the Arena deck "{name}".', { name: result.deck_name })
        : t('Starter deck bought. {count} cards added to your collection.', { count: result.card_count }))
      onOpenedPacks?.([{
        product: {
          name: t('{name} Starter Deck', { name: result.name }), product_kind: 'starter', wrapper_src: PACK_WRAPPERS.permanent,
          collage_images: (result.cards || []).map(card => card.source_image_id && `/api/images/${card.source_image_id}/thumb`).filter(Boolean),
        },
        cards: result.cards || [],
      }])
    } catch (error) {
      if (error.response?.status === 400) delete pendingIds.current[starter.creator_id]
      toast.error(apiErrorMessage(error, t('Could not buy the starter deck')))
    } finally {
      setBuying(null)
      onBusyChange?.(false)
      await Promise.allSettled(['tcg-v2-starters', 'tcg-v2-workshop', 'tcg-v2-summary', 'tcg-v2-catalog', 'profile', 'arena-decks', 'arena-collection'].map(key => qc.invalidateQueries({ queryKey: [key] })))
    }
  }

  return <div className="starter-shop">
    <header className="starter-shop-head">
      <div>
        <h2><Swords size={20} />{t('Arena Starter Decks')}</h2>
        <p>{t('Everything you need to play the Arena: a Leader and 20 Common cards on a real energy curve. Your first purchase of each deck also saves it as an Arena deck.')}</p>
      </div>
      <button type="button" className="starter-shop-choose" onClick={() => setPicking(true)}><Settings2 size={18} />{t('Choose starters')}</button>
    </header>
    {isLoading && <p>{t('Loading starter decks…')}</p>}
    {isError && <p role="alert">{t('Could not load starter decks.')} <button type="button" onClick={() => refetch()}>{t('Retry')}</button></p>}
    {!isLoading && !isError && !starters.length && <div className="starter-shop-empty">
      <Layers size={30} />
      <p>{t('No starter decks are on sale yet. Choose up to 3 creators or characters to sell their starter decks here.')}</p>
      <button type="button" className="collection-shop-buy" onClick={() => setPicking(true)}><Settings2 size={18} />{t('Choose starters')}</button>
    </div>}
    <div className="starter-shop-grid">{starters.map(starter => <article key={starter.creator_id} className="starter-shop-card">
      <div className="starter-shop-leader">
        {starter.leader ? <TCGV2CardFace card={lightFace(starter.leader)} width={150} /> : <Layers size={42} />}
      </div>
      <div className="starter-shop-body">
        <h3>{t('{name} Starter Deck', { name: starter.name })}</h3>
        {starter.available ? <>
          <p><Crown size={16} /> {t('Leader')}: {starter.name} ({starter.leader_rarity}) · {t('{count} cards', { count: starter.card_count })} · {t('{count} different', { count: starter.distinct_cards })}</p>
          <p>{Object.entries(starter.types || {}).map(([type, count]) => `${count} ${t(type)}`).join(' · ')}</p>
          <div className="starter-shop-curve" aria-label={t('Energy curve')}>
            {Object.entries(starter.curve || {}).map(([cost, count]) => <span key={cost} title={t('{count} cards cost {cost}', { count, cost })}>
              <i style={{ height: `${Math.max(4, count * 6)}px` }} /><b>{cost}</b>
            </span>)}
          </div>
          {starter.purchase_count > 0 && <p className="starter-shop-note">{t('Bought {count} times', { count: starter.purchase_count })}{starter.deck_saved ? ` · ${t('Arena deck saved')}` : ''}</p>}
        </> : <p className="starter-shop-note">{starter.reason}</p>}
        <div className="collection-shop-price"><Coins size={19} /><strong>{Number(starter.price || 0).toLocaleString()}</strong><span>{t('Vault Credits')}</span></div>
        <button type="button" className="collection-shop-buy" disabled={!starter.available || Boolean(buying) || credits < starter.price} onClick={() => buy(starter)}>
          <Swords size={18} />{t(buying === starter.creator_id ? 'Preparing your purchase...' : credits < starter.price ? 'Not enough Credits' : 'Buy starter deck')}
        </button>
      </div>
    </article>)}</div>
    {picking && <StarterPicker selected={starters.map(starter => starter.creator_id)} max={data?.max_selected || 3} onClose={() => setPicking(false)} />}
  </div>
}
