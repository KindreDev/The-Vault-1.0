import React, { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, Sparkles, Tag as TagIcon, X } from 'lucide-react'
import toast from 'react-hot-toast'
import TagAutocompleteInput from '../TagAutocompleteInput'
import { creatorsApi, apiErrorMessage } from '../../lib/api'
import { useT } from '../../i18n'

const chipStyle = {
  background: 'color-mix(in srgb, var(--c-accent) 16%, rgba(0,0,0,0.35))',
  color: 'var(--c-accent-text)',
  border: '0.5px solid color-mix(in srgb, var(--c-accent) 35%, transparent)',
}

/**
 * Hand-set tags on a creator profile: chips that open the Creators list
 * filtered by that tag, plus an inline editor with suggestions read from her
 * files. Suggestions are only applied when clicked.
 */
export default function CreatorTagsRow({ creator }) {
  const t = useT()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  // Local copy so quick successive edits build on each other instead of on
  // the last server response.
  const [tags, setTagsState] = useState(creator.tags || [])
  const tagsRef = useRef(tags)          // read by add/remove so a comma-separated paste adds every tag
  const setTags = (next) => { tagsRef.current = next; setTagsState(next) }
  const inFlight = useRef(false)
  const pending = useRef(null)
  useEffect(() => { setTags(creator.tags || []) }, [creator.id, (creator.tags || []).join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: suggestions = [] } = useQuery({
    queryKey: ['creator-tag-suggestions', creator.id],
    queryFn: () => creatorsApi.tagSuggestions(creator.id).then(r => r.data),
    enabled: editing,
    staleTime: 5 * 60 * 1000,
  })

  // One save in flight at a time; edits made meanwhile go out as one save
  // of the newest list when it returns, so an older save can't land last.
  const flush = async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      while (pending.current) {
        const next = pending.current
        pending.current = null
        const saved = (await creatorsApi.setTags(creator.id, next)).data.tags
        if (!pending.current) {
          qc.setQueryData(['creator', String(creator.id)], old => (old ? { ...old, tags: saved } : old))
          qc.invalidateQueries({ queryKey: ['creator-tag-options'] })
          qc.invalidateQueries({ queryKey: ['creators'] })
          qc.invalidateQueries({ queryKey: ['tags'] })
        }
      }
    } catch (e) {
      pending.current = null
      toast.error(apiErrorMessage(e, t('Could not save tags')))
      setTags(creator.tags || [])
    } finally {
      inFlight.current = false
    }
  }

  const commit = (next) => {
    setTags(next)
    pending.current = next
    flush()
  }
  const add = (name) => { if (!tagsRef.current.includes(name)) commit([...tagsRef.current, name]) }
  const remove = (name) => commit(tagsRef.current.filter(x => x !== name))
  const openFiltered = (name) => navigate(`/creators?tags=${encodeURIComponent(name)}`)
  const freshSuggestions = suggestions.filter(s => !tags.includes(s.name))

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        {tags.map(name => (
          <span key={name} className="inline-flex items-center gap-1.5 text-[16px] pl-3 pr-2 py-1 rounded-full" style={chipStyle}>
            <button type="button" onClick={() => openFiltered(name)} className="cursor-pointer hover:underline"
                    title={t('Show creators with this tag')}>
              {name}
            </button>
            {editing && (
              <button type="button" onClick={() => remove(name)} aria-label={t('Remove tag')}
                      className="cursor-pointer opacity-60 hover:opacity-100">
                <X size={13} />
              </button>
            )}
          </span>
        ))}
        <button type="button" onClick={() => setEditing(v => !v)}
                className="inline-flex items-center gap-1.5 text-[16px] px-3 py-1 rounded-full cursor-pointer transition-colors hover:bg-[rgba(255,255,255,0.12)]"
                style={{ background: 'rgba(0,0,0,0.3)', color: 'rgba(255,255,255,0.6)', border: '0.5px dashed rgba(255,255,255,0.2)' }}>
          {editing ? <><Check size={14} /> {t('Done')}</> : <>{tags.length ? <TagIcon size={14} /> : <Plus size={14} />} {tags.length ? t('Edit tags') : t('Add tags')}</>}
        </button>
      </div>

      {editing && (
        <div className="flex flex-col gap-2 max-w-xl">
          <TagAutocompleteInput onAdd={add} exclude={tags} placeholder={t('Add a tag, e.g. latex, feet, bodypaint…')} autoFocus />
          {freshSuggestions.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[16px]" style={{ color: 'rgba(255,255,255,0.5)', textShadow: '0 1px 3px rgba(0,0,0,0.9)' }}>
                <Sparkles size={14} /> {t('Common in her files')}
              </span>
              {freshSuggestions.map(s => (
                <button key={s.id} type="button" onClick={() => add(s.name)}
                        title={t('{pct}% of her tagged files', { pct: Math.round(s.share * 100) })}
                        className="inline-flex items-center gap-1 text-[16px] px-3 py-1 rounded-full cursor-pointer transition-colors hover:bg-[rgba(255,255,255,0.14)]"
                        style={{ background: 'rgba(0,0,0,0.35)', color: 'rgba(255,255,255,0.75)', border: '0.5px solid rgba(255,255,255,0.12)' }}>
                  <Plus size={13} /> {s.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
