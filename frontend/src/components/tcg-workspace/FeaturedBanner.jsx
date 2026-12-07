import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Sparkles } from 'lucide-react'
import { tcgV2Api } from '../../lib/api'
import { useT } from '../../i18n'
import './starter-shop.css'

function when(iso, locale) {
  if (!iso) return ''
  return new Date(iso).toLocaleString(locale, { weekday: 'long', hour: '2-digit', minute: '2-digit' })
}

function Slot({ slot, label, timeLabel, icon: Icon }) {
  const t = useT()
  if (!slot?.subject_id) return <div className="featured-banner-slot is-empty"><Icon size={20} /><div><small>{t(label)}</small><strong>{t('Nobody qualifies yet')}</strong></div></div>
  return <div className="featured-banner-slot">
    {slot.avatar ? <img src={slot.avatar} alt="" /> : <Icon size={22} />}
    <div>
      <small>{t(label)}</small>
      <strong>{slot.subject_name}</strong>
      <span>{t(slot.subject_kind === 'character' ? 'Character' : 'Creator')} · {t('{count} cards', { count: slot.card_count })} · {timeLabel}</span>
    </div>
  </div>
}

// Featured tab header: who is featured now and who is up next (half-week slots).
export default function FeaturedBanner() {
  const t = useT()
  const { data } = useQuery({ queryKey: ['tcg-v2-featured'], queryFn: () => tcgV2Api.featured().then(r => r.data), staleTime: 60_000 })
  if (!data) return null
  const locale = undefined
  return <div className="featured-banner">
    <Slot slot={data.current} label="Featured now" icon={Sparkles} timeLabel={t('until {time}', { time: when(data.current?.ends_at, locale) })} />
    <Slot slot={data.next} label="Next up" icon={CalendarClock} timeLabel={t('from {time}', { time: when(data.next?.starts_at, locale) })} />
  </div>
}
