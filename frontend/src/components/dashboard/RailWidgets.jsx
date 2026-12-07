import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Cpu, Gift, HardDrive, Layers, LoaderCircle, MessageCircle, Moon, Newspaper, Plug, Swords, Timer, Unplug } from 'lucide-react'
import { arenaApi, dashboardApi, feedApi, tcgV2Api } from '../../lib/api'
import { useDeviceStore } from '../../store/deviceStore'
import { deviceService } from '../../services/device'
import { useVaultStore } from '../../store/vault'
import { useT } from '../../i18n'
import { ErrorRetry, RailCard, RailLink } from './dashParts'

const muted = { color: 'rgba(255,255,255,0.45)' }
const RARITY_V2 = { C: '#888780', R: '#378ADD', SR: '#7F77DD', UR: '#BA7517', SPR: '#E0B0FF' }

function Loading() {
  return <div className="flex flex-col gap-2">{[0, 1, 2].map(i => <div key={i} className="skeleton rounded-[6px]" style={{ height: 18 }} />)}</div>
}

function Bar({ pct, color = 'var(--c-accent)' }) {
  return (
    <div className="h-[6px] rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.08)' }}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
    </div>
  )
}

function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

function untilText(target, now, t) {
  const diff = Math.max(0, target - now)
  const d = Math.floor(diff / 86400000)
  const h = Math.floor((diff % 86400000) / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  if (d > 0) return t('{d}d {h}h', { d, h })
  if (h > 0) return t('{h}h {m}m', { h, m })
  return t('{m}m', { m: Math.max(1, m) })
}

// ── Horoscope ─────────────────────────────────────────────────────────────────
export function HoroscopeWidget() {
  const t = useT()
  const q = useQuery({ queryKey: ['dashboard-horoscope'], queryFn: () => dashboardApi.horoscope().then(r => r.data), staleTime: 3600000 })
  const r = q.data
  return (
    <RailCard icon={Moon} iconColor="var(--c-amber)" title={t('Gooner horoscope')}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorRetry onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-2">
          {r.source === 'erika'
            ? <p className="text-[16px] leading-snug" style={{ color: 'rgba(255,255,255,0.8)' }}>{r.text}</p>
            : r.lines.map((line, i) => (
                <p key={i} className="text-[16px] leading-snug" style={{ color: 'rgba(255,255,255,0.8)' }}>{t(line.key, line.params)}</p>
              ))}
          {r.erika_offline && <p className="text-[16px]" style={muted}>{t('Erika is offline, so the stars wrote this one.')}</p>}
        </div>
      )}
    </RailCard>
  )
}

// ── Device ────────────────────────────────────────────────────────────────────
const PROVIDERS = { intiface: 'Intiface', handy: 'The Handy', serial: 'Serial (T-Code)' }

export function DeviceStatusWidget() {
  const t = useT()
  const navigate = useNavigate()
  const status = useDeviceStore(s => s.status)
  const provider = useDeviceStore(s => s.provider)
  const devices = useDeviceStore(s => s.devices)
  const errorMsg = useDeviceStore(s => s.errorMsg)
  const [busy, setBusy] = useState(false)
  const connected = status === 'connected'
  const color = connected ? 'var(--c-green)' : status === 'error' ? 'var(--c-pink)' : 'rgba(255,255,255,0.3)'
  const label = { connected: t('Connected'), connecting: t('Connecting…'), error: t('Error'), disconnected: t('Not connected') }[status] || status
  const toggle = () => {
    setBusy(true)
    deviceService.quickToggleConnection({ timeoutMs: 3000 }).catch(() => {}).finally(() => setBusy(false))
  }
  return (
    <RailCard icon={Cpu} iconColor="var(--c-accent)" title={t('Device')}
              action={<RailLink onClick={() => navigate('/device-control')}>{t('open →')}</RailLink>}>
      <div className="flex items-center gap-2 mb-1">
        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color, boxShadow: connected ? `0 0 8px ${color}` : 'none' }} />
        <span className="text-[16px] font-medium" style={{ color: 'rgba(255,255,255,0.85)' }}>{label}</span>
      </div>
      {connected && <div className="text-[16px] truncate" style={muted}>{PROVIDERS[provider] || provider}{devices?.[0]?.name ? ` · ${devices[0].name}` : ''}</div>}
      {status === 'error' && errorMsg && <div className="text-[16px] truncate" style={muted} title={errorMsg}>{errorMsg}</div>}
      <button type="button" onClick={toggle} disabled={busy || status === 'connecting'}
              className="mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-[8px] text-[16px] font-medium cursor-pointer disabled:opacity-50"
              style={{ background: 'color-mix(in srgb, var(--c-accent) 14%, transparent)', color: 'var(--c-accent-text)', border: '0.5px solid color-mix(in srgb, var(--c-accent) 30%, transparent)' }}>
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : connected ? <Unplug size={15} /> : <Plug size={15} />}
        {connected ? t('Disconnect') : t('Quick connect')}
      </button>
    </RailCard>
  )
}

// ── DMs and VaultGram ─────────────────────────────────────────────────────────
function Avatar({ creator, size = 32 }) {
  return <img src={creator?.has_avatar ? `/api/creators/${creator.id}/avatar-thumb?size=96` : '/logo.png'} alt=""
              className="rounded-full object-cover flex-shrink-0" style={{ width: size, height: size }} />
}

export function DmPingsWidget() {
  const t = useT()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['feed-dm'], queryFn: () => feedApi.dmPings().then(r => r.data), staleTime: 60000 })
  const pings = q.data ?? []
  return (
    <RailCard icon={MessageCircle} iconColor="var(--c-pink)" title={t('DMs')}
              action={pings.length > 0 && <span className="px-2 rounded-full text-[16px]" style={{ background: 'color-mix(in srgb, var(--c-pink) 25%, transparent)', color: 'var(--c-pink-text)' }}>{pings.length}</span>}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorRetry onRetry={() => q.refetch()} /> : !pings.length
        ? <div className="text-[16px]" style={muted}>{t('No new messages.')}</div>
        : <div className="flex flex-col gap-2">
            {pings.slice(0, 4).map(p => (
              <button key={p.id} type="button" onClick={() => navigate('/feed')}
                      className="flex items-center gap-2.5 text-left rounded-[8px] p-1.5 -m-1.5 cursor-pointer hover:bg-[rgba(255,255,255,0.05)]">
                <Avatar creator={p.creator} />
                <div className="min-w-0">
                  <div className="text-[16px] font-medium truncate" style={{ color: 'rgba(255,255,255,0.85)' }}>{p.creator?.name}</div>
                  <div className="text-[16px] truncate" style={muted}>{p.message}</div>
                </div>
              </button>
            ))}
          </div>}
    </RailCard>
  )
}

export function VaultGramWidget() {
  const t = useT()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['dashboard-vaultgram'], queryFn: () => feedApi.list({ limit: 3 }).then(r => r.data), staleTime: 120000 })
  const posts = (Array.isArray(q.data) ? q.data : q.data?.items ?? []).slice(0, 3)
  return (
    <RailCard icon={Newspaper} iconColor="var(--c-accent)" title={t('VaultGram')}
              action={<RailLink onClick={() => navigate('/feed')}>{t('open →')}</RailLink>}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorRetry onRetry={() => q.refetch()} /> : !posts.length
        ? <div className="text-[16px]" style={muted}>{t('No posts yet.')}</div>
        : <div className="flex flex-col gap-3">
            {posts.map(post => (
              <button key={post.id} type="button" onClick={() => navigate('/feed')}
                      className="flex gap-2.5 text-left cursor-pointer group">
                {post.images?.[0]
                  ? <img src={`/api/images/${post.images[0].id}/thumb`} alt="" loading="lazy"
                         className="rounded-[8px] object-cover flex-shrink-0" style={{ width: 56, height: 72 }} />
                  : <Avatar creator={post.creator} size={56} />}
                <div className="min-w-0">
                  <div className="text-[16px] font-medium truncate group-hover:underline" style={{ color: 'rgba(255,255,255,0.85)' }}>{post.creator?.name}</div>
                  <div className="text-[16px] leading-snug line-clamp-2" style={muted}>{post.caption}</div>
                </div>
              </button>
            ))}
          </div>}
    </RailCard>
  )
}

// ── TCG ───────────────────────────────────────────────────────────────────────
export function PackTimerWidget() {
  const t = useT()
  const navigate = useNavigate()
  const now = useNow()
  const profile = useVaultStore(s => s.profile)
  const packs = useQuery({ queryKey: ['tcg-v2-packs'], queryFn: () => tcgV2Api.packs().then(r => r.data), staleTime: 300000 })
  const today = new Date(now)
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime()
  const nextRelease = new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime()
  const list = Array.isArray(packs.data) ? packs.data : []
  const tokens = list.reduce((sum, p) => sum + (p.tokens || 0), 0)
  const ending = list
    .map(p => ({ name: p.name, end: Date.parse(p.available_until || p.launch_ends_at || '') }))
    .filter(p => p.end > now).sort((a, b) => a.end - b.end).slice(0, 2)
  const spinReady = profile?.spin_available !== false
  const Row = ({ label, value, accent }) => (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[16px] truncate" style={muted}>{label}</span>
      <span className="text-[16px] font-semibold flex-shrink-0" style={{ color: accent || 'rgba(255,255,255,0.85)' }}>{value}</span>
    </div>
  )
  return (
    <RailCard icon={Timer} iconColor="var(--c-amber)" title={t('Pack timer')}
              action={<RailLink onClick={() => navigate('/collection')}>{t('shop →')}</RailLink>}>
      <div className="flex flex-col gap-2">
        <Row label={t('Daily spin')} value={spinReady ? t('Ready') : untilText(midnight, now, t)} accent={spinReady ? 'var(--c-green-text)' : undefined} />
        {tokens > 0 && <Row label={t('Free packs')} value={t('{count} ready', { count: tokens })} accent="var(--c-green-text)" />}
        <Row label={t('Next monthly release')} value={untilText(nextRelease, now, t)} />
        {ending.map(p => <Row key={p.name} label={t('{name} ends', { name: p.name })} value={untilText(p.end, now, t)} accent="var(--c-pink-text)" />)}
      </div>
    </RailCard>
  )
}

export function CollectionProgressWidget() {
  const t = useT()
  const navigate = useNavigate()
  const summary = useQuery({ queryKey: ['tcg-v2-summary'], queryFn: () => tcgV2Api.summary().then(r => r.data), staleTime: 120000 })
  const sets = useQuery({ queryKey: ['tcg-v2-sets'], queryFn: () => tcgV2Api.sets().then(r => r.data), staleTime: 300000 })
  const s = summary.data
  const closest = (Array.isArray(sets.data) ? sets.data : [])
    .filter(x => x.completion && !x.completion.set_complete && x.completion.base_owned > 0)
    .sort((a, b) => b.completion.percent - a.completion.percent).slice(0, 3)
  const Item = ({ name, owned, total, pct, color }) => (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[16px] truncate" style={{ color: 'rgba(255,255,255,0.8)' }}>{name}</span>
        <span className="text-[16px] flex-shrink-0" style={muted}>{owned}/{total}</span>
      </div>
      <Bar pct={pct} color={color} />
    </div>
  )
  return (
    <RailCard icon={Layers} iconColor="var(--c-accent)" title={t('Collection')}
              action={<RailLink onClick={() => navigate('/collection')}>{t('open →')}</RailLink>}>
      {summary.isPending ? <Loading /> : summary.isError ? <ErrorRetry onRetry={() => summary.refetch()} /> : (
        <div className="flex flex-col gap-3">
          <Item name={t('Whole catalogue')} owned={s.owned_printings} total={s.catalog_total}
                pct={s.catalog_total ? (100 * s.owned_printings) / s.catalog_total : 0} color="var(--c-amber)" />
          {s.current_release && (
            <Item name={s.current_release.name} owned={s.current_release.completion.base_owned}
                  total={s.current_release.completion.base_total} pct={s.current_release.completion.percent} />
          )}
          {closest.map(x => (
            <Item key={x.id} name={x.name} owned={x.completion.base_owned} total={x.completion.base_total}
                  pct={x.completion.percent} color="var(--c-green)" />
          ))}
        </div>
      )}
    </RailCard>
  )
}

export function NewestPullsWidget() {
  const t = useT()
  const navigate = useNavigate()
  const q = useQuery({
    queryKey: ['tcg-v2-newest-pulls'],
    queryFn: () => tcgV2Api.catalog({ ownership: 'owned', sort: 'newest_acquired', limit: 6 }).then(r => r.data),
    staleTime: 60000,
  })
  const items = q.data?.items ?? []
  return (
    <RailCard icon={Gift} iconColor="var(--c-pink)" title={t('Newest pulls')}
              action={<RailLink onClick={() => navigate('/collection')}>{t('open →')}</RailLink>}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorRetry onRetry={() => q.refetch()} /> : !items.length
        ? <div className="text-[16px]" style={muted}>{t('No cards yet.')}</div>
        : <div className="grid grid-cols-3 gap-2">
            {items.map(item => {
              const color = RARITY_V2[item.rarity] || 'var(--c-accent)'
              return (
                <button key={item.id} type="button" onClick={() => navigate('/collection')} title={item.identity?.display_name}
                        className="relative rounded-[8px] overflow-hidden cursor-pointer"
                        style={{ aspectRatio: '5/7', border: `1.5px solid ${color}`, boxShadow: `0 0 10px ${color}55`, background: '#111' }}>
                  {item.card?.thumb_url && <img src={item.card.thumb_url} alt="" loading="lazy" className="w-full h-full object-cover" />}
                  <span className="absolute bottom-1 left-1 px-1.5 rounded-full text-[16px] font-bold leading-tight"
                        style={{ background: 'rgba(0,0,0,0.7)', color }}>{item.rarity}</span>
                </button>
              )
            })}
          </div>}
    </RailCard>
  )
}

// ── Disk usage ────────────────────────────────────────────────────────────────
function size(bytes) {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`
  return `${Math.round(bytes / 1e9)} GB`
}

export function DiskUsageWidget() {
  const t = useT()
  const q = useQuery({ queryKey: ['dashboard-widget', 'disk-usage'], queryFn: () => dashboardApi.widget('disk-usage').then(r => r.data), staleTime: 600000 })
  const drives = q.data ?? []
  return (
    <RailCard icon={HardDrive} iconColor="var(--c-green)" title={t('Disk usage')}>
      {q.isPending ? <Loading /> : q.isError ? <ErrorRetry onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-3">
          {drives.map(d => {
            const pct = d.total ? (100 * d.used) / d.total : 0
            const low = d.total && d.free / d.total < 0.1
            const roles = d.roles.map(r => (r === 'library' ? t('Library') : t('Vault data'))).join(' · ')
            return (
              <div key={d.drive} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[16px] font-semibold" style={{ color: 'rgba(255,255,255,0.85)' }}>{d.drive} <span className="font-normal" style={muted}>{roles}</span></span>
                </div>
                <Bar pct={pct} color={low ? 'var(--c-pink)' : 'var(--c-green)'} />
                <div className="text-[16px]" style={{ color: low ? 'var(--c-pink-text)' : 'rgba(255,255,255,0.45)' }}>
                  {t('{free} free of {total}', { free: size(d.free), total: size(d.total) })}
                </div>
                {d.vault_media > 0 && <div className="text-[16px]" style={muted}>{t('Vault media: {size}', { size: size(d.vault_media) })}</div>}
              </div>
            )
          })}
        </div>
      )}
    </RailCard>
  )
}

// ── Arena ─────────────────────────────────────────────────────────────────────
// Rules §1, §6.13: a link to the Arena and her best set, featured for a day after a win.
export function ArenaWidget() {
  const t = useT()
  const navigate = useNavigate()
  const summary = useQuery({ queryKey: ['arena-summary'], queryFn: () => arenaApi.summary().then(r => r.data), staleTime: 60000 })
  const d = summary.data
  const f = d?.featured
  return (
    <RailCard icon={Swords} iconColor="var(--c-pink)" title={t('Arena')}
              action={<RailLink onClick={() => navigate('/arena')}>{d?.active ? t('resume →') : t('fight →')}</RailLink>}>
      {d && <div className="flex flex-col gap-2">
        <span className="text-[16px]" style={muted}>
          {t('{w} wins · {l} losses · {c} conquered', { w: d.wins, l: d.losses, c: d.conquered })}
        </span>
        {f && (
          <button type="button" onClick={() => navigate(`/galleries/${f.gallery_id}`)}
                  className="flex items-center gap-3 text-left cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-white/5"
                  style={{ background: 'none', border: 'none', color: 'inherit' }}>
            {f.cover && <img src={f.cover} alt="" className="w-12 h-12 rounded-md object-cover flex-shrink-0" />}
            <span className="flex flex-col min-w-0">
              <span className="text-[16px] font-semibold truncate">{f.name}</span>
              <span className="text-[14px] truncate" style={muted}>{t('Won from {name} · featured today', { name: f.creator_name })}</span>
            </span>
          </button>
        )}
      </div>}
    </RailCard>
  )
}

export const RAIL_WIDGETS = {
  arena: ArenaWidget,
  horoscope: HoroscopeWidget,
  device: DeviceStatusWidget,
  dm_pings: DmPingsWidget,
  vaultgram: VaultGramWidget,
  pack_timer: PackTimerWidget,
  collection_progress: CollectionProgressWidget,
  newest_pulls: NewestPullsWidget,
  disk_usage: DiskUsageWidget,
}
