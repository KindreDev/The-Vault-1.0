import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Tag as TagIcon, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { creatorsApi } from '../../lib/api'
import { useT } from '../../i18n'

/**
 * Creators toolbar filter for hand-set creator tags. Multi-select: a creator
 * must have every picked tag. `value` is an array of tag names.
 * Hidden until at least one creator has a tag.
 */
export default function CreatorTagFilter({ value = [], onChange }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef(null)

  const { data: options = [] } = useQuery({
    queryKey: ['creator-tag-options'],
    queryFn: () => creatorsApi.tagOptions().then(r => r.data),
    staleTime: 60 * 1000,
  })

  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  useEffect(() => { if (!open) setQuery('') }, [open])

  const picked = useMemo(() => new Set(value), [value])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? options.filter(o => o.name.includes(q)) : options
  }, [options, query])

  if (!options.length && !value.length) return null

  const active = value.length > 0
  const toggle = (name) => onChange(picked.has(name) ? value.filter(v => v !== name) : [...value, name])

  return (
    <div ref={ref} className="relative vault-row-control">
      <button
        type="button"
        onMouseDown={e => { e.preventDefault(); setOpen(o => !o) }}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] cursor-pointer"
        style={{
          background: active ? 'color-mix(in srgb, var(--c-accent) 20%, transparent)' : 'rgba(255,255,255,0.05)',
          color: active ? 'var(--c-accent-text)' : 'rgba(255,255,255,0.45)',
          border: `0.5px solid ${active ? 'color-mix(in srgb, var(--c-accent) 40%, transparent)' : 'rgba(255,255,255,0.08)'}`,
        }}>
        <TagIcon size={11} />
        {active ? (value.length === 1 ? value[0] : `${value.length} ${t('tags')}`) : t('Tags')}
        {active
          ? <X size={11} onMouseDown={e => { e.stopPropagation(); e.preventDefault(); onChange([]) }} className="cursor-pointer" />
          : <ChevronDown size={11} />}
      </button>

      {open && (
        <div className="absolute top-full mt-1 left-0 z-50 rounded-[10px] shadow-2xl animate-menu-pop overflow-hidden flex flex-col"
             onWheel={e => e.stopPropagation()}
             style={{ background: '#1e1e1e', border: '0.5px solid rgba(255,255,255,0.15)', minWidth: 230, maxHeight: 'min(380px, calc(100dvh - 120px))' }}>
          <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search...')}
                 onMouseDown={e => e.stopPropagation()}
                 className="m-2 px-2.5 py-1.5 rounded-[6px] text-[16px] outline-none"
                 style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.85)', border: '0.5px solid rgba(255,255,255,0.1)' }} />
          <div className="overflow-y-auto pb-1" style={{ overscrollBehavior: 'contain', scrollbarWidth: 'thin' }}>
            {shown.map(opt => {
              const on = picked.has(opt.name)
              return (
                <button key={opt.id} type="button" onMouseDown={e => { e.preventDefault(); toggle(opt.name) }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[16px] cursor-pointer hover:bg-[rgba(255,255,255,0.06)] transition-colors"
                        style={{ color: on ? 'var(--c-accent-text)' : 'rgba(255,255,255,0.75)' }}>
                  <span className="w-4 flex-shrink-0">{on && <Check size={14} />}</span>
                  <span className="flex-1 truncate">{opt.name}</span>
                  <span style={{ color: 'rgba(255,255,255,0.3)' }}>{opt.creator_count}</span>
                </button>
              )
            })}
            {!shown.length && (
              <div className="px-3 py-2 text-[16px]" style={{ color: 'rgba(255,255,255,0.35)' }}>{t('No matches')}</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
