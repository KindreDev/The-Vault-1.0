import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Search, Swords, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { apiErrorMessage, tcgV2Api } from '../../lib/api'
import { useT } from '../../i18n'
import ModalLayer from '../ModalLayer'

// Pick up to 3 creators/characters whose starter decks the Shop sells. Only
// those with a Leader card and enough different Common cards are listed.
export default function StarterPicker({ selected = [], max = 3, onClose }) {
  const t = useT()
  const qc = useQueryClient()
  const [chosen, setChosen] = useState(selected)
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const { data: candidates = [], isLoading, isError } = useQuery({
    queryKey: ['tcg-v2-starter-candidates'],
    queryFn: () => tcgV2Api.starterCandidates().then(r => r.data),
  })
  const byId = useMemo(() => Object.fromEntries(candidates.map(item => [item.creator_id, item])), [candidates])
  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    const list = needle ? candidates.filter(item => item.name.toLocaleLowerCase().includes(needle)) : candidates
    return list.slice(0, 200)
  }, [candidates, search])

  function toggle(id) {
    setChosen(current => current.includes(id) ? current.filter(item => item !== id) : current.length >= max ? current : [...current, id])
  }

  async function save() {
    setSaving(true)
    try {
      const { data } = await tcgV2Api.setStarters(chosen)
      qc.setQueryData(['tcg-v2-starters'], data)
      qc.invalidateQueries({ queryKey: ['tcg-v2-starter-candidates'] })
      onClose()
    } catch (error) {
      toast.error(apiErrorMessage(error, t('Could not save starter decks')))
    } finally {
      setSaving(false)
    }
  }

  return <ModalLayer><div className="starter-picker-backdrop" onMouseDown={onClose}>
    <div className="starter-picker" role="dialog" aria-modal="true" aria-label={t('Choose starters')} onMouseDown={event => event.stopPropagation()}>
      <header>
        <Swords size={18} />
        <h2>{t('Choose starters')}</h2>
        <span>{chosen.length} / {max}</span>
        <button type="button" aria-label={t('Close')} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="starter-picker-chosen">
        {chosen.length ? chosen.map(id => <button type="button" key={id} onClick={() => toggle(id)}>{byId[id]?.name || `#${id}`}<X size={15} /></button>)
          : <p>{t('Pick up to {count} creators or characters.', { count: max })}</p>}
      </div>
      <label className="starter-picker-search"><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder={t('Search creators and characters')} autoFocus /></label>
      <div className="starter-picker-list">
        {isLoading && <p>{t('Finding creators with a full starter deck…')}</p>}
        {isError && <p role="alert">{t('Could not load the list.')}</p>}
        {visible.map(item => {
          const on = chosen.includes(item.creator_id)
          return <button type="button" key={item.creator_id} className={on ? 'is-on' : ''} disabled={!on && chosen.length >= max} onClick={() => toggle(item.creator_id)}>
            {item.avatar ? <img src={item.avatar} alt="" /> : <span className="starter-picker-avatar" />}
            <span><strong>{item.name}</strong><small>{t(item.kind === 'character' ? 'Character' : 'Creator')} · {t('{count} Common cards', { count: item.common_cards })}</small></span>
            {on && <Check size={18} />}
          </button>
        })}
        {!isLoading && !visible.length && <p>{t('No matches.')}</p>}
      </div>
      <footer>
        <button type="button" className="starter-picker-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="collection-shop-buy" disabled={saving} onClick={save}>{t(saving ? 'Saving…' : 'Save starters')}</button>
      </footer>
    </div>
  </div></ModalLayer>
}
