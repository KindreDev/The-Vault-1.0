import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { dashboardApi } from '../../lib/api'
import { useT } from '../../i18n'

const OPTIONS = [
  { value: 'templates', label: 'Templates', desc: 'Instant, works offline' },
  { value: 'erika',     label: 'Erika',     desc: 'Written by Erika, needs Ollama' },
]

// Settings → Appearance → Dashboard: who writes the Gooner horoscope widget.
export default function HoroscopeSetting() {
  const t = useT()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['dashboard-prefs'], queryFn: () => dashboardApi.prefs().then(r => r.data) })
  const save = useMutation({
    mutationFn: (source) => dashboardApi.updatePrefs({ horoscope_source: source }).then(r => r.data),
    onSuccess: (prefs) => {
      qc.setQueryData(['dashboard-prefs'], prefs)
      qc.invalidateQueries({ queryKey: ['dashboard-horoscope'] })
    },
    onError: () => toast.error(t('Could not save')),
  })
  const current = data?.horoscope_source ?? 'templates'
  return (
    <div>
      <div className="text-[16px] font-semibold text-white/55 mb-2">{t('Gooner horoscope')}</div>
      <div className="flex gap-2">
        {OPTIONS.map(o => (
          <button key={o.value} type="button" onClick={() => save.mutate(o.value)} disabled={save.isPending}
                  className="flex-1 py-2 px-3 rounded-[8px] text-left cursor-pointer transition-all"
                  style={{ background: current === o.value ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.03)', border: `1px solid ${current === o.value ? 'var(--c-accent)' : 'rgba(255,255,255,0.08)'}` }}>
            <div className="text-[16px]" style={{ color: current === o.value ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.55)' }}>{t(o.label)}</div>
            <div className="text-[16px] text-white/35">{t(o.desc)}</div>
          </button>
        ))}
      </div>
    </div>
  )
}
