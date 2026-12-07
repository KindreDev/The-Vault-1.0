import { Crown, Layers, Lock, SlidersHorizontal, Swords, Ticket, Trophy, Zap } from 'lucide-react'
import { useT } from '../../../i18n'
import { DIFFICULTIES, Skulls } from './Difficulty'
import { artPosition, avatarThumb, cardArt } from './media'

// Her Leader style, from her personality (rules §6.2 Leader passives, her side).
const STYLE = {
  warm: 'vigor', mommy: 'vigor', deredere: 'vigor',
  bold: 'fierce', dominant: 'fierce', yandere: 'fierce', cold: 'fierce',
  shy: 'guard', dandere: 'guard', kuudere: 'guard', tsundere: 'guard',
  teasing: 'tease', playful: 'tease',
}
const STYLE_TEXT = {
  vigor: ['Vigor', 'Her Leader gives her extra Stamina.'],
  fierce: ['Fierce', 'Every card she plays hits harder.'],
  guard: ['Guard', 'Extra blocks, and more Stamina on a strong Leader.'],
  tease: ['Tease', 'A longer climax window and a little extra Stamina.'],
}

// Your deck and difficulty right above the Fight button, so a fight is one click.
function Loadout({ prefs, byId, onSetup }) {
  const t = useT()
  const leader = byId[prefs.deck?.leader_card_id]
  const art = cardArt(leader?.face)
  return (
    <div className="ah-spot-loadout">
      <div className="diffs" role="radiogroup" aria-label={t('Difficulty')}>
        {DIFFICULTIES.map(d => (
          <button key={d.id} type="button" role="radio" aria-checked={prefs.difficulty === d.id}
            className={`d-${d.id} ${prefs.difficulty === d.id ? 'on' : ''}`} onClick={() => prefs.setDifficulty(d.id)}>
            <Skulls id={d.id} size={14} /><b>{t(d.label)}</b>
          </button>
        ))}
      </div>
      <button type="button" className="deck" onClick={onSetup} data-tip={t('Deck, stakes and device')}>
        <span className="cover" style={art ? { backgroundImage: `url("${art}")`, backgroundPosition: artPosition(leader?.face) } : undefined} />
        <span className="txt"><small>{t('Deck')}</small><b>{prefs.deck ? prefs.deck.name : t('No deck')}</b></span>
        <SlidersHorizontal size={18} />
      </button>
    </div>
  )
}

// The big panel beside the roster: who you are about to fight.
export default function Spotlight({ opponent: o, prefs, byId = {}, onFight, onSetup }) {
  const t = useT()
  if (!o) return <aside className="ah-spot empty"><Swords size={42} /><span>{t('Pick a creator to fight')}</span></aside>
  const style = STYLE_TEXT[STYLE[o.personality]]
  const locked = !!o.denied_until
  const blocked = !o.fightable || locked
  return (
    <aside className={`ah-spot ${o.conquered ? 'gold' : ''}`} key={o.id}>
      <div className="portrait">
        {o.avatar ? <img src={avatarThumb(o.avatar, 900)} alt="" decoding="async" /> : <div className="ph"><Swords size={60} /></div>}
        {o.hof_rank && <span className="ribbon"><Trophy size={16} /> #{o.hof_rank} {t('Hall of Fame')}</span>}
        <div className="nameplate">
          <span className="kind" data-tip={style ? `${t(style[0])}: ${t(style[1])}` : t('Her personality: how she plays and talks')}>{t(o.personality)}{o.creator_type === 'character' ? ` · ${t('Character')}` : ''}</span>
          <h2>{o.name}</h2>
        </div>
      </div>
      <div className="stats">
        <div data-tip={t('Her Hall of Fame rank: her cards hit this much harder')}><Zap size={18} /><b>+{o.power}%</b><small>{t('Power')}</small></div>
        <div data-tip={t('Hall of Fame crowns she won from your gooning')}><Crown size={18} /><b>{o.crowns}</b><small>{t('Crowns')}</small></div>
        <div data-tip={t('Your wins and losses against her')}><Swords size={18} /><b>{o.wins}–{o.losses}</b><small>{t('Record')}</small></div>
        <div data-tip={t('Cards she can build her deck from')}><Layers size={18} /><b>{o.catalogue_cards}</b><small>{t('Her cards')}</small></div>
      </div>
      <div className="tags">
        {o.conquered && <span className="gold" data-tip={t('You beat her at least once')}><Trophy size={16} /> {t('Conquered')}</span>}
        {o.rematch_level > 0 && <span data-tip={t('Every win makes her next fight harder')}><Swords size={16} /> {t('Rematch {n}', { n: o.rematch_level })}</span>}
        {o.hof_ticket && <span className="gold"><Ticket size={16} /> {t('You own her HOF card')}</span>}
        {locked && <span className="red"><Lock size={16} /> {t('She denied you. No rematch until {time}', { time: new Date(o.denied_until).toLocaleTimeString() })}</span>}
        {!o.fightable && <span className="red"><Layers size={16} /> {t('Not enough cards for a deck yet')}</span>}
      </div>
      <Loadout prefs={prefs} byId={byId} onSetup={() => onSetup(o)} />
      <button type="button" className="ah-fight" disabled={blocked || !prefs.deckId} onClick={() => onFight(o)}>
        <Swords size={24} /> {t('Fight')}
      </button>
    </aside>
  )
}
