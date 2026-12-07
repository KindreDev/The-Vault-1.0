import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, RotateCcw, Swords, Trophy, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import ModalLayer from '../ModalLayer'
import './arena.css'

const MOODS = [
  { id: 'soft', label: 'Soft', hint: 'Shown when she goes easy on you' },
  { id: 'horny', label: 'Horny', hint: 'Shown when she gets turned on' },
  { id: 'angry', label: 'Angry', hint: 'Shown when you provoke her' },
  { id: 'break', label: 'About to break', hint: 'Shown when her Stamina is nearly gone' },
]

function PortraitPicker({ creatorId, mood, onPick, onClose }) {
  const t = useT()
  const candidates = useQuery({
    queryKey: ['arena-portrait-candidates', creatorId, mood.id],
    queryFn: () => arenaApi.portraitCandidates(creatorId, mood.id).then(r => r.data),
  })
  return (
    <ModalLayer>
      <div className="arena-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
        <div className="arena-modal arena-root" style={{ width: 'min(1100px, 94vw)' }}>
          <header>
            <h2>{t('Arena portrait: {mood}', { mood: t(mood.label) })}</h2>
            <button type="button" className="arena-btn" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
          </header>
          <section>
            <span className="arena-muted">{t(mood.hint)}</span>
            {candidates.isLoading && <span className="arena-muted">{t('Loading her photos…')}</span>}
            <div className="arena-portrait-grid">
              {(candidates.data || []).map(c => (
                <button key={c.image_id} type="button" onClick={() => onPick(c.image_id)} title={t('Use this photo')}>
                  <img src={c.thumb} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </ModalLayer>
  )
}

// Her Arena record, the Conquered badge and the mood portraits she shows in
// battle (rules §6.13, §10.4). Manual picks win over the spice fallback.
export default function CreatorArenaPanel({ creatorId }) {
  const t = useT()
  const qc = useQueryClient()
  const [picking, setPicking] = useState(null)
  const info = useQuery({ queryKey: ['arena-creator', creatorId], queryFn: () => arenaApi.creator(creatorId).then(r => r.data) })
  const save = async (mood, imageId) => {
    try {
      const { data } = await arenaApi.setPortrait(creatorId, { mood, image_id: imageId })
      qc.setQueryData(['arena-creator', creatorId], data)
      setPicking(null)
    } catch (error) {
      toast.error(error?.response?.data?.detail || t('Could not save the portrait'))
    }
  }
  const d = info.data
  if (!d) return null
  return (
    <div className="arena-root arena-creator-panel">
      <div className="head">
        <h3><Swords size={18} /> {t('Arena')}</h3>
        {d.conquered && <span className="arena-conquered"><Trophy size={16} /> {t('Conquered')}</span>}
        {d.denied_until && <span className="arena-muted"><Lock size={14} /> {t('She denied you until {time}', { time: new Date(d.denied_until).toLocaleTimeString() })}</span>}
        <span className="arena-muted">{t('{w} wins · {l} losses', { w: d.wins, l: d.losses })}{d.rematch_level ? ` · ${t('Rematch {n}', { n: d.rematch_level })}` : ''}</span>
      </div>
      <div className="arena-mood-row">
        {MOODS.map(mood => {
          const p = d.portraits[mood.id]
          return (
            <div key={mood.id} className={`arena-mood-slot mood-${mood.id}`}>
              <button type="button" className="pic" onClick={() => setPicking(mood)} title={t('Pick her {mood} portrait', { mood: t(mood.label) })}>
                {p ? <img src={p.url} alt="" /> : <span className="arena-muted">{t('Pick')}</span>}
              </button>
              <span>{t(mood.label)}</span>
              <span className="arena-muted">{p?.manual ? t('Your pick') : p ? t('Automatic') : t('None')}</span>
              {p?.manual && (
                <button type="button" className="arena-btn" onClick={() => save(mood.id, null)} title={t('Go back to the automatic photo')}>
                  <RotateCcw size={14} /> {t('Reset')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {picking && <PortraitPicker creatorId={creatorId} mood={picking} onPick={id => save(picking.id, id)} onClose={() => setPicking(null)} />}
    </div>
  )
}
