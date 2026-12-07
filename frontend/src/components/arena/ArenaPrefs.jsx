import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'

// Arena options in Settings: who the Arena may put in front of you.
export default function ArenaPrefs() {
  const t = useT()
  const qc = useQueryClient()
  const prefs = useQuery({ queryKey: ['arena-settings'], queryFn: () => arenaApi.settings().then(r => r.data) })
  const on = !!prefs.data?.hide_male_artists
  const toggle = async () => {
    try {
      const { data } = await arenaApi.saveSettings({ hide_male_artists: !on })
      qc.setQueryData(['arena-settings'], data)
      for (const key of ['arena-opponents', 'arena-ranked-opponents', 'arena-ranked-standings', 'arena-ranked-feed']) {
        qc.invalidateQueries({ queryKey: [key] })
      }
    } catch {
      toast.error(t('Could not save the Arena setting'))
    }
  }
  return (
    <div className="flex items-center justify-between gap-4 p-3 rounded-[9px]"
      style={{ background: 'rgba(255,255,255,0.035)', border: '0.5px solid rgba(255,255,255,0.08)' }}>
      <div>
        <div className="text-[17px] font-semibold text-white/75">{t('Hide male artists')}</div>
        <div className="text-[16px] text-white/40 mt-1">
          {t('Artists with Gender set to Male never show up as opponents, in Ranked or on the leaderboard. Set Gender on the creator profile.')}
        </div>
      </div>
      <button type="button" role="switch" aria-checked={on} onClick={toggle} disabled={prefs.isLoading}
        className="relative flex-shrink-0 w-14 h-8 rounded-full cursor-pointer transition-colors"
        style={{ background: on ? 'var(--c-pink)' : 'rgba(255,255,255,0.12)' }}>
        <span className="absolute top-1 w-6 h-6 rounded-full bg-white transition-all" style={{ left: on ? 28 : 4 }} />
      </button>
    </div>
  )
}
