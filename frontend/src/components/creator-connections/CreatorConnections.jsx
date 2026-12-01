import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2, Plus, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import AddConnectionModal from './AddConnectionModal'
import { RELATION_COLORS, RELATION_LABELS, avatarSrc } from './connectionLabels'
import { creatorsApi, apiErrorMessage } from '../../lib/api'
import { useT } from '../../i18n'

export function useCreatorConnections(creatorId) {
  return useQuery({
    queryKey: ['creator-connections', Number(creatorId)],
    queryFn: () => creatorsApi.connections(creatorId).then(r => r.data),
    staleTime: 60 * 1000,
  })
}

function Portrait({ creator }) {
  const src = avatarSrc(creator, 240)
  return src
    ? <img src={src} alt="" loading="lazy" className="w-full h-full object-cover object-top" />
    : <div className="w-full h-full flex items-center justify-center text-[28px]" style={{ color: 'rgba(255,255,255,0.35)' }}>
        {creator.name?.[0]?.toUpperCase() || '?'}
      </div>
}

function LinkCard({ link, onOpen, onRemove }) {
  const t = useT()
  const color = RELATION_COLORS[link.relation] || 'var(--c-accent)'
  return (
    <div className="group relative w-[132px] flex-shrink-0 cursor-pointer" onClick={() => onOpen(link.creator.id)}>
      <div className="w-[132px] h-[168px] rounded-[10px] overflow-hidden"
           style={{ background: 'rgba(255,255,255,0.05)', border: `1px solid color-mix(in srgb, ${color} 45%, transparent)` }}>
        <Portrait creator={link.creator} />
      </div>
      <button type="button" aria-label={t('Remove connection')} title={t('Remove connection')}
              onClick={e => { e.stopPropagation(); onRemove(link) }}
              className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              style={{ background: 'rgba(0,0,0,0.7)', color: 'rgba(255,255,255,0.85)' }}>
        <X size={14} />
      </button>
      <div className="mt-1.5 text-[16px] truncate" style={{ color: 'rgba(255,255,255,0.9)' }}>{link.creator.name}</div>
      <div className="text-[16px] truncate" style={{ color: `color-mix(in srgb, ${color} 80%, white)` }}>{t(RELATION_LABELS[link.relation] || link.relation)}</div>
      {link.note && <div className="text-[16px] truncate" title={link.note} style={{ color: 'rgba(255,255,255,0.4)' }}>{link.note}</div>}
    </div>
  )
}

function AppearsCard({ row, onOpen, onLink }) {
  const t = useT()
  return (
    <div className="group relative w-[112px] flex-shrink-0 cursor-pointer" onClick={() => onOpen(row.creator.id)}>
      <div className="w-[112px] h-[142px] rounded-[10px] overflow-hidden"
           style={{ background: 'rgba(255,255,255,0.05)', border: '0.5px solid rgba(255,255,255,0.1)' }}>
        <Portrait creator={row.creator} />
      </div>
      <button type="button" aria-label={t('Add connection')} title={t('Add connection')}
              onClick={e => { e.stopPropagation(); onLink(row.creator) }}
              className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              style={{ background: 'rgba(0,0,0,0.7)', color: 'var(--c-accent-text)' }}>
        <Link2 size={14} />
      </button>
      <div className="mt-1.5 text-[16px] truncate" style={{ color: 'rgba(255,255,255,0.85)' }}>{row.creator.name}</div>
      <div className="text-[16px]" style={{ color: 'rgba(255,255,255,0.4)' }}>
        {t('{n} shared galleries', { n: row.shared_galleries })}
      </div>
    </div>
  )
}

/**
 * Profile box: links set by hand (friends, partners, agency, OCs) and the
 * creators who share galleries with her.
 */
export default function CreatorConnections({ creator }) {
  const t = useT()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [adding, setAdding] = useState(null) // null | { other }
  const { data } = useCreatorConnections(creator.id)
  const links = data?.links || []
  const appears = data?.appears_with || []

  const remove = useMutation({
    mutationFn: (link) => creatorsApi.deleteLink(link.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['creator-connections'] }),
    onError: (e) => toast.error(apiErrorMessage(e, t('Could not remove the connection'))),
  })

  const open = (id) => navigate(`/creators/${id}`)

  return (
    <div className="rounded-[12px] px-5 py-4"
         style={{ background: 'rgba(255,255,255,0.04)', border: '0.5px solid rgba(255,255,255,0.08)' }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[18px] font-medium" style={{ color: 'rgba(255,255,255,0.88)' }}>
          <Users size={17} /> {t('Connections')}
        </div>
        <button type="button" onClick={() => setAdding({ other: null })}
                className="inline-flex items-center gap-1.5 text-[16px] px-3 py-1.5 rounded-full cursor-pointer"
                style={{ background: 'color-mix(in srgb, var(--c-accent) 15%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 30%, transparent)' }}>
          <Plus size={14} /> {t('Add connection')}
        </button>
      </div>

      {!links.length && !appears.length && (
        <div className="mt-2 text-[16px]" style={{ color: 'rgba(255,255,255,0.4)' }}>
          {t('No connections yet. Link friends, partners, or original characters.')}
        </div>
      )}

      {links.length > 0 && (
        <div className="mt-4 flex gap-3 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
          {links.map(l => <LinkCard key={l.id} link={l} onOpen={open} onRemove={(link) => remove.mutate(link)} />)}
        </div>
      )}

      {appears.length > 0 && (
        <div className="mt-4">
          <div className="text-[16px] mb-2" style={{ color: 'rgba(255,255,255,0.5)' }}>{t('Often appears with')}</div>
          <div className="flex gap-3 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
            {appears.map(r => <AppearsCard key={r.creator.id} row={r} onOpen={open} onLink={(c) => setAdding({ other: c })} />)}
          </div>
        </div>
      )}

      {adding && <AddConnectionModal creator={creator} initialOther={adding.other} onClose={() => setAdding(null)} />}
    </div>
  )
}

/** Header chip on an OC's profile: "OC by <artist>". */
export function OcCreditChips({ creatorId }) {
  const t = useT()
  const navigate = useNavigate()
  const { data } = useCreatorConnections(creatorId)
  const makers = (data?.links || []).filter(l => l.relation === 'creator_of_this')
  if (!makers.length) return null
  return makers.map(l => (
    <button key={l.id} type="button" onClick={() => navigate(`/creators/${l.creator.id}`)}
            className="text-[16px] px-3 py-1 rounded-full cursor-pointer hover:underline"
            style={{ background: 'color-mix(in srgb, var(--c-accent) 14%, rgba(0,0,0,0.3))', color: 'var(--c-accent-text)' }}>
      {t('OC by {name}', { name: l.creator.name })}
    </button>
  ))
}
