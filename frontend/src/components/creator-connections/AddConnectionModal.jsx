import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2, Search, X } from 'lucide-react'
import toast from 'react-hot-toast'
import ModalLayer from '../ModalLayer'
import { creatorsApi, apiErrorMessage } from '../../lib/api'
import { useT } from '../../i18n'
import { avatarSrc } from './connectionLabels'

function Avatar({ creator, size = 36 }) {
  const src = avatarSrc(creator, 120)
  return src
    ? <img src={src} alt="" className="rounded-full object-cover flex-shrink-0" style={{ width: size, height: size }} />
    : <div className="rounded-full flex items-center justify-center flex-shrink-0 text-[16px]"
           style={{ width: size, height: size, background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.5)' }}>
        {creator?.name?.[0]?.toUpperCase() || '?'}
      </div>
}

/**
 * Link this creator to another one: friends, partners, same agency, or an
 * original character in either direction. `initialOther` prefills the pick
 * (used by the "appears with" list).
 */
export default function AddConnectionModal({ creator, initialOther = null, onClose }) {
  const t = useT()
  const qc = useQueryClient()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [other, setOther] = useState(initialOther)
  const [kind, setKind] = useState('friend')
  const [note, setNote] = useState('')

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(id)
  }, [query])

  const { data: results = [], isFetching } = useQuery({
    queryKey: ['creator-link-search', debounced],
    queryFn: () => creatorsApi.list({ search: debounced, limit: 12, sort_by: 'name' }).then(r => r.data),
    enabled: !other && debounced.length >= 1,
    staleTime: 30 * 1000,
  })

  const save = useMutation({
    mutationFn: () => creatorsApi.addLink(creator.id, other.id, kind, note || undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['creator-connections'] })
      toast.success(t('Connection saved'))
      onClose()
    },
    onError: (e) => toast.error(apiErrorMessage(e, t('Could not save the connection'))),
  })

  const otherName = other?.name || t('them')
  const kinds = [
    { value: 'friend', label: t('Friends') },
    { value: 'partner', label: t('Partners') },
    { value: 'agency', label: t('Same agency / studio') },
    { value: 'has_oc', label: t('{other} is an OC made by {name}', { other: otherName, name: creator.name }) },
    { value: 'oc_of', label: t('{name} is an OC made by {other}', { other: otherName, name: creator.name }) },
  ]
  const shownResults = results.filter(r => r.id !== creator.id)

  return (
    <ModalLayer>
      <div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in" style={{ background: 'rgba(0,0,0,0.7)' }}
           onMouseDown={e => { if (e.target === e.currentTarget && !save.isPending) onClose() }}>
        <div className="rounded-[14px] w-[560px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-64px)] flex flex-col animate-modal-pop shadow-2xl"
             style={{ background: 'var(--c-card, #1e1e1e)', border: '0.5px solid rgba(255,255,255,0.15)' }}>
          <div className="flex items-center justify-between px-5 pt-5 pb-3">
            <div className="flex items-center gap-2 text-[18px] font-medium" style={{ color: 'rgba(255,255,255,0.92)' }}>
              <Link2 size={17} /> {t('Add connection')}
            </div>
            <button type="button" onClick={onClose} aria-label={t('Close')} className="cursor-pointer text-[rgba(255,255,255,0.4)] hover:text-white"><X size={17} /></button>
          </div>

          <div className="px-5 pb-4 overflow-y-auto flex flex-col gap-4" style={{ overscrollBehavior: 'contain' }}>
            {/* Who */}
            <div>
              <div className="text-[16px] mb-2" style={{ color: 'rgba(255,255,255,0.5)' }}>{t('Connect {name} with', { name: creator.name })}</div>
              {other ? (
                <div className="flex items-center gap-3 px-3 py-2 rounded-[10px]"
                     style={{ background: 'color-mix(in srgb, var(--c-accent) 12%, transparent)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 35%, transparent)' }}>
                  <Avatar creator={other} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[16px] truncate" style={{ color: 'rgba(255,255,255,0.92)' }}>{other.name}</div>
                    <div className="text-[16px] capitalize" style={{ color: 'rgba(255,255,255,0.45)' }}>{t(other.creator_type)}</div>
                  </div>
                  <button type="button" onClick={() => setOther(null)} className="text-[16px] cursor-pointer hover:underline" style={{ color: 'var(--c-accent-text)' }}>
                    {t('Change')}
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 px-3 py-2 rounded-[10px]"
                       style={{ background: 'rgba(255,255,255,0.05)', border: '0.5px solid rgba(255,255,255,0.1)' }}>
                    <Search size={15} style={{ color: 'rgba(255,255,255,0.35)' }} />
                    <input autoFocus value={query} onChange={e => setQuery(e.target.value)}
                           placeholder={t('Search creators and characters…')}
                           className="bg-transparent outline-none flex-1 text-[16px]" style={{ color: 'rgba(255,255,255,0.85)' }} />
                  </div>
                  <div className="mt-2 flex flex-col">
                    {shownResults.map(r => (
                      <button key={r.id} type="button" onClick={() => setOther(r)}
                              className="flex items-center gap-3 px-2 py-1.5 rounded-[8px] text-left cursor-pointer hover:bg-[rgba(255,255,255,0.06)] transition-colors">
                        <Avatar creator={r} size={32} />
                        <span className="flex-1 truncate text-[16px]" style={{ color: 'rgba(255,255,255,0.85)' }}>{r.name}</span>
                        <span className="text-[16px] capitalize" style={{ color: 'rgba(255,255,255,0.35)' }}>{t(r.creator_type)}</span>
                      </button>
                    ))}
                    {debounced && !isFetching && !shownResults.length && (
                      <div className="px-2 py-1.5 text-[16px]" style={{ color: 'rgba(255,255,255,0.35)' }}>{t('No matches')}</div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* How */}
            <div>
              <div className="text-[16px] mb-2" style={{ color: 'rgba(255,255,255,0.5)' }}>{t('Connection')}</div>
              <div className="flex flex-col gap-1.5">
                {kinds.map(k => {
                  const on = kind === k.value
                  return (
                    <button key={k.value} type="button" onClick={() => setKind(k.value)}
                            className="text-left px-3 py-2 rounded-[10px] text-[16px] cursor-pointer transition-colors"
                            style={{
                              background: on ? 'color-mix(in srgb, var(--c-accent) 18%, transparent)' : 'rgba(255,255,255,0.04)',
                              color: on ? 'var(--c-accent-text)' : 'rgba(255,255,255,0.75)',
                              border: `0.5px solid ${on ? 'color-mix(in srgb, var(--c-accent) 45%, transparent)' : 'rgba(255,255,255,0.08)'}`,
                            }}>
                      {k.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Note */}
            <div>
              <div className="text-[16px] mb-2" style={{ color: 'rgba(255,255,255,0.5)' }}>{t('Note (optional)')}</div>
              <input value={note} onChange={e => setNote(e.target.value)} maxLength={200}
                     placeholder={t('e.g. met at a convention, shoots together often')}
                     className="w-full px-3 py-2 rounded-[10px] outline-none text-[16px]"
                     style={{ background: 'rgba(255,255,255,0.05)', border: '0.5px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)' }} />
            </div>
          </div>

          <div className="flex justify-end gap-2 px-5 py-4" style={{ borderTop: '0.5px solid rgba(255,255,255,0.08)' }}>
            <button type="button" onClick={onClose}
                    className="px-4 py-2 rounded-[10px] text-[16px] cursor-pointer"
                    style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.7)' }}>
              {t('Cancel')}
            </button>
            <button type="button" onClick={() => save.mutate()} disabled={!other || save.isPending}
                    className="px-4 py-2 rounded-[10px] text-[16px] cursor-pointer disabled:opacity-40 disabled:cursor-default"
                    style={{ background: 'color-mix(in srgb, var(--c-accent) 25%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 45%, transparent)' }}>
              {t('Save')}
            </button>
          </div>
        </div>
      </div>
    </ModalLayer>
  )
}
