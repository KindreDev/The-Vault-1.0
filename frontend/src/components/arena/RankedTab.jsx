import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Crown, Flame, Lock, Swords, Trophy } from 'lucide-react'
import { useT } from '../../i18n'
import { arenaApi } from '../../lib/api'
import rank0 from '../../assets/arena/rank_0.webp'
import rank1 from '../../assets/arena/rank_1.webp'
import rank2 from '../../assets/arena/rank_2.webp'
import rank3 from '../../assets/arena/rank_3.webp'
import rank4 from '../../assets/arena/rank_4.webp'
import rank5 from '../../assets/arena/rank_5.webp'
import rank6 from '../../assets/arena/rank_6.webp'
import { DeckShelf } from './hub/DeckBox'
import { DIFF_LABEL } from './hub/Difficulty'
import { avatarThumb } from './hub/media'

const TIER_COLOR = ['#c98a5a', '#c7cbd6', '#ffd55a', '#7fe0d4', '#7ab8ff', '#c27bff', '#ff4d8d']
const TIER_ART = [rank0, rank1, rank2, rank3, rank4, rank5, rank6]
const TIER_NAMES = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Vault Legend']
const TIER_FLOOR = [0, 200, 400, 600, 800, 1000, 1200]

// A tier crest: its own painted emblem (Klein), glowing in the tier color.
export function TierEmblem({ tier, size = 120, dim = false, tip }) {
  return (
    <span className={`arena-emblem art ${dim ? 'dim' : ''}`} style={{ '--tier': TIER_COLOR[tier] || '#fff', '--size': `${size}px` }} data-tip={tip}>
      <img src={TIER_ART[tier] || TIER_ART[0]} alt="" draggable={false} />
    </span>
  )
}

function DeckChoice({ decks, collection = [], value, onChange }) {
  const t = useT()
  const valid = decks.filter(d => d.validation?.valid)
  const byId = useMemo(() => Object.fromEntries(collection.map(c => [c.card_id, c])), [collection])
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <h3 className="ah-h">{t('Your deck')}</h3>
      <DeckShelf decks={valid} byId={byId} value={value} onChange={onChange} compact />
      {valid.length === 0 && <span className="arena-warn">{t('No playable deck. Fix one in the Decks tab.')}</span>}
    </div>
  )
}

// Rules §8.3: the promotion fight against a gatekeeper, paid for with an Offering.
function PromotionPanel({ me, decks, collection, starting, onStart }) {
  const t = useT()
  const [deckId, setDeckId] = useState(null)
  const [offering, setOffering] = useState([])
  const hofs = useMemo(() => collection.filter(c => c.role === 'hof'), [collection])
  const valid = decks.filter(d => d.validation?.valid)
  const deck = deckId ?? valid[0]?.id
  const toggle = id => setOffering(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]))
  return (
    <section className="arena-rk-promo">
      <TierEmblem tier={me.tier + 1} size={110} />
      <div className="arena-promo">
        <h2>{t('Promotion to {tier}', { tier: t(me.next_tier) })}</h2>
        <p className="arena-muted" style={{ margin: 0 }}>
          {t('Beat a {next} gatekeeper on Brutal. Lose and your Offering is gone.', { next: t(me.next_tier) })}
        </p>
        <strong>{t('Offering needed')}: {t(me.offering)}</strong>
        <div className="arena-stake-list">
          {hofs.map(c => (
            <button key={c.card_id} type="button" className={offering.includes(c.card_id) ? 'on' : ''} onClick={() => toggle(c.card_id)}>
              <span>{c.face?.display_name}</span><span className="arena-muted">{c.rarity} · HOF</span>
              <span>{offering.includes(c.card_id) ? '✓' : ''}</span>
            </button>
          ))}
          {hofs.length === 0 && <span className="arena-muted">{t('You own no HOF cards to offer.')}</span>}
        </div>
        <DeckChoice decks={decks} collection={collection} value={deck} onChange={setDeckId} />
        <button type="button" className="ah-fight small" style={{ justifySelf: 'start' }} disabled={!deck || !offering.length || starting}
          onClick={() => onStart(deck, offering)}>
          <Crown size={18} /> {starting ? t('Finding the gatekeeper…') : t('Fight for {tier}', { tier: t(me.next_tier) })}
        </button>
      </div>
    </section>
  )
}

// Ranked matchmaking (rules §8): your deck, then Find match. The ladder picks
// a creator near your RP at random; the ones in range show as faces only.
function FindRanked({ me, opponents, decks, collection, starting, onFind }) {
  const t = useT()
  const [deckId, setDeckId] = useState(null)
  const valid = decks.filter(d => d.validation?.valid)
  const deck = deckId ?? valid[0]?.id
  const near = opponents.filter(o => o.near)
  return (
    <section className="arena-rk-find">
      <div className="top">
        <div className="pool">
          <h3 className="arena-rk-title"><Swords size={20} /> {t('Ranked match')}</h3>
          <div className="faces">
            {near.slice(0, 10).map(o => (
              <span key={o.creator_id} data-tip={`${o.name} · ${o.points} ${t('RP')}`} style={{ '--tier': TIER_COLOR[o.tier] }}>
                {o.avatar && <img src={avatarThumb(o.avatar, 160)} alt="" loading="lazy" decoding="async" />}
              </span>
            ))}
            <small>{near.length ? t('{n} creators near your rank', { n: near.length }) : t('Nobody near your rank right now')}</small>
          </div>
        </div>
        <div className="terms">
          <span data-tip={t('Your tier sets the difficulty')}><Swords size={18} /><small>{t('Difficulty')}</small><b>{t(DIFF_LABEL[me.difficulty] || me.difficulty)}</b></span>
          <span className="stake" data-tip={t('Ranked always bets cards from your deck. Win and you take hers.')}><Lock size={18} /><small>{t('Stake')}</small><b>{t(me.auto_stake)}</b></span>
        </div>
      </div>
      <div className="go">
        <DeckChoice decks={decks} collection={collection} value={deck} onChange={setDeckId} />
        <button type="button" className="ah-fight" disabled={!deck || starting || !near.length} onClick={() => onFind(deck)}>
          <Swords size={22} /> {starting ? t('Finding…') : t('Find ranked match')}
        </button>
      </div>
    </section>
  )
}

function Hero({ m }) {
  const t = useT()
  const floor = TIER_FLOOR[m.tier] ?? 0
  const progress = m.next_floor ? Math.max(0, Math.min(100, Math.round(((m.points - floor) / (m.next_floor - floor)) * 100))) : 100
  return (
    <section className="arena-rk-hero" style={{ '--tier': TIER_COLOR[m.tier] }}>
      <TierEmblem tier={m.tier} size={150} />
      <div className="who">
        <span className="season">{t('Season {key}', { key: m.season })}</span>
        <h2>{t(m.tier_name)}</h2>
        <div className="rp"><b>{m.points}</b><span>{t('RP')}</span></div>
        <div className="arena-rk-progress"><b style={{ width: `${progress}%` }} /></div>
        <span className="arena-muted">
          {m.next_tier ? t('{n} RP to {tier}', { n: Math.max(0, m.next_floor - m.points), tier: t(m.next_tier) }) : t('Top tier')}
        </span>
      </div>
      <div className="arena-rk-stats">
        <div><b>#{m.position}</b><span>{t('of {n}', { n: m.ladder_size })}</span></div>
        <div><b>{m.wins}–{m.losses}</b><span>{t('W–L')}</span></div>
        <div><b className={m.streak > 1 ? 'hot' : ''}>{m.streak > 0 ? `${m.streak}` : '0'}</b><span>{t('Streak')}</span></div>
        <div><b>{m.peak}</b><span>{t('Peak')}</span></div>
      </div>
      {m.champion && <span className="arena-rk-champ"><Trophy size={16} /> {t('Arena Champion')}</span>}
    </section>
  )
}

function Ladder({ tier }) {
  const t = useT()
  return (
    <div className="arena-rk-ladder">
      {TIER_NAMES.map((name, i) => (
        <div key={name} className={i === tier ? 'now' : i < tier ? 'done' : ''}>
          <TierEmblem tier={i} size={i === tier ? 84 : 58} dim={i > tier} />
          <strong>{t(name)}</strong>
          <span>{TIER_FLOOR[i]}</span>
        </div>
      ))}
    </div>
  )
}

function Podium({ rows }) {
  const t = useT()
  const top = [rows[1], rows[0], rows[2]].filter(Boolean)
  return (
    <div className="arena-rk-podium">
      {top.map(r => (
        <div key={r.key} className={`p${r.position}`}>
          <span className="pic" style={r.avatar ? { backgroundImage: `url("${avatarThumb(r.avatar, 240)}")` } : undefined}>
            {r.position === 1 && <Crown className="crown" size={28} />}
          </span>
          <strong>{r.name === 'You' ? t('You') : r.name}</strong>
          <span className="arena-muted">{r.points} {t('RP')}</span>
          <div className="step"><b>{r.position}</b></div>
        </div>
      ))}
    </div>
  )
}

// Rules §8: tiers, your rank, matchmaking, standings, results feed, rivalries.
export default function RankedTab({ decks, collection, starting, onStartRanked, onStartPromotion }) {
  const t = useT()
  const me = useQuery({ queryKey: ['arena-ranked-me'], queryFn: () => arenaApi.rankedMe().then(r => r.data) })
  const opponents = useQuery({ queryKey: ['arena-ranked-opponents'], queryFn: () => arenaApi.rankedOpponents().then(r => r.data) })
  const standings = useQuery({ queryKey: ['arena-ranked-standings'], queryFn: () => arenaApi.rankedStandings().then(r => r.data) })
  const feed = useQuery({ queryKey: ['arena-ranked-feed'], queryFn: () => arenaApi.rankedFeed().then(r => r.data), refetchInterval: 60000 })
  const m = me.data
  if (!m) return <div className="arena-empty">{t('Loading the ladder…')}</div>
  const rows = standings.data?.rows || []
  return (
    <div className="arena-ranked">
      <Hero m={m} />
      <Ladder tier={m.tier} />
      {m.promotion_ready
        ? <PromotionPanel me={m} decks={decks} collection={collection} starting={starting} onStart={onStartPromotion} />
        : (
          <FindRanked me={m} opponents={opponents.data || []} decks={decks} collection={collection} starting={starting}
            onFind={deckId => onStartRanked(deckId, null)} />
        )}
      <div className="arena-ranked-cols">
        <section className="arena-panel">
          <h3><Trophy size={16} /> {t('Leaderboard')}</h3>
          {rows.length >= 3 && <Podium rows={rows} />}
          <div className="arena-rk-table">
            {rows.slice(3).map(r => (
              <div key={r.key} className={r.key === 'player' ? 'you' : ''}>
                <span className="pos">{r.position}</span>
                <span className="pic">{r.avatar && <img src={avatarThumb(r.avatar, 120)} alt="" loading="lazy" decoding="async" />}</span>
                <span className="name">{r.name === 'You' ? t('You') : r.name}</span>
                <TierEmblem tier={r.tier} size={34} tip={t(r.tier_name)} />
                <b>{r.points}</b>
                <span className="arena-muted">{r.wins}–{r.losses}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="arena-panel">
          <h3><Flame size={16} /> {t('Latest results')}</h3>
          <div className="arena-rk-feed">
            {(feed.data?.results || []).slice(0, 14).map(r => (
              <div key={r.id} className={r.you ? 'you' : ''}>
                <strong>{r.winner === 'You' ? t('You') : r.winner}</strong>
                <span className="arena-muted">{t('beat')}</span>
                <span>{r.loser === 'You' ? t('you') : r.loser}</span>
                <b className="up">+{r.up}</b>
              </div>
            ))}
          </div>
          {(feed.data?.streaks || []).length > 0 && <>
            <h3 style={{ marginTop: 14 }}>{t('On a streak')}</h3>
            <div className="arena-perks">{feed.data.streaks.map(s => <span key={s.name}><Flame size={14} /> {s.name} · {s.streak}</span>)}</div>
          </>}
          {(feed.data?.rivals || []).length > 0 && <>
            <h3 style={{ marginTop: 14 }}>{t('Rivals')}</h3>
            <div className="arena-perks">{feed.data.rivals.map(r => <span key={r.creator_id}>{r.name} · {r.wins}–{r.losses}</span>)}</div>
          </>}
        </section>
      </div>
    </div>
  )
}
