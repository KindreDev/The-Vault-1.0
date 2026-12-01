import React, { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FolderOpen, FolderPlus } from 'lucide-react'
import toast from 'react-hot-toast'
import { galleriesApi } from '../lib/api'
import { useT } from '../i18n'
import ModalLayer from './ModalLayer'
import FolderPicker from './FolderPicker'

const LAST_PARENT_KEY = 'vault_new_gallery_parent'

function lastParent() {
  try { return localStorage.getItem(LAST_PARENT_KEY) || '' } catch { return '' }
}

// A new gallery is a real folder: the app makes "<parent>\<name>" on disk so
// files can be moved into it straight away.
export default function CreateGalleryModal({ onClose }) {
  const t = useT()
  const [name, setName] = useState('')
  const [parent, setParent] = useState(lastParent)
  const [picking, setPicking] = useState(false)
  const qc = useQueryClient()

  const sep = parent.includes('/') && !parent.includes('\\') ? '/' : '\\'
  const preview = parent && name.trim() ? `${parent.replace(/[\\/]+$/, '')}${sep}${name.trim()}` : ''

  const createMutation = useMutation({
    mutationFn: () => galleriesApi.create({ name: name.trim(), parent_folder: parent }),
    onSuccess: () => {
      try { localStorage.setItem(LAST_PARENT_KEY, parent) } catch { /* only a convenience */ }
      toast.success(t('Gallery "{name}" created!', { name: name.trim() }))
      qc.invalidateQueries({ queryKey: ['galleries'] })
      onClose()
    },
    onError: (err) => toast.error(err.response?.data?.detail || t('Failed to create gallery')),
  })

  const ready = name.trim() && parent && !createMutation.isPending
  const submit = () => { if (ready) createMutation.mutate() }

  return (
    <ModalLayer><div className="fixed inset-0 z-50 flex items-center justify-center animate-fade-in" style={{ background: 'rgba(0,0,0,0.7)' }}
         onMouseDown={e => { if (e.target === e.currentTarget && !picking) onClose() }}>
      <div className="rounded-[14px] p-5 animate-modal-pop shadow-2xl" style={{ width: 440, maxWidth: '94vw', background: 'var(--c-surface, #1e1e1e)', border: '0.5px solid rgba(255,255,255,0.15)' }}>
        <div className="text-[18px] font-medium text-[rgba(255,255,255,0.9)] mb-4 flex items-center gap-2">
          <FolderPlus size={16} style={{ color: 'var(--c-accent)' }} /> {t('New gallery')}
        </div>
        <input
          autoFocus value={name} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose() }}
          placeholder={t('Gallery name…')}
          className="w-full px-3 py-2 rounded-[8px] text-[16px] outline-none mb-3"
          style={{ background: 'rgba(255,255,255,0.07)', color: 'rgba(255,255,255,0.85)', border: '0.5px solid rgba(255,255,255,0.15)' }}
        />
        <div className="text-[16px] mb-1.5" style={{ color: 'rgba(255,255,255,0.55)' }}>{t('Create its folder inside')}</div>
        <button type="button" onClick={() => setPicking(true)}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-[8px] text-[16px] text-left cursor-pointer hover:bg-white/[0.09] mb-3"
                style={{ background: 'rgba(255,255,255,0.05)', border: '0.5px solid rgba(255,255,255,0.15)', color: parent ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.45)' }}>
          <FolderOpen size={17} style={{ flexShrink: 0, color: 'var(--c-accent)' }} />
          <span className="truncate">{parent || t('Choose a folder…')}</span>
        </button>
        {preview && (
          <div className="text-[16px] mb-4 break-all" style={{ color: 'rgba(255,255,255,0.45)' }}>
            {t('New folder:')} <span className="font-mono" style={{ color: 'rgba(255,255,255,0.7)' }}>{preview}</span>
          </div>
        )}
        <div className="flex gap-2 justify-end">
          <button type="button" onMouseDown={onClose}
                  className="px-4 py-1.5 rounded-full text-[16px] cursor-pointer"
                  style={{ background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.6)' }}>
            {t('Cancel')}
          </button>
          <button type="button" onMouseDown={submit} disabled={!ready}
                  className="px-4 py-1.5 rounded-full text-[16px] font-medium cursor-pointer disabled:opacity-40"
                  style={{ background: 'color-mix(in srgb, var(--c-accent) 30%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 50%, transparent)' }}>
            {createMutation.isPending ? t('Creating…') : t('Create')}
          </button>
        </div>
      </div>
      {picking && (
        <FolderPicker initialPath={parent} onSelect={path => setParent(path)} onClose={() => setPicking(false)} />
      )}
    </div></ModalLayer>
  )
}
