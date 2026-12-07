import { useEffect, useState } from 'react'
import { HelpCircle, X } from 'lucide-react'
import { useT } from '../../../i18n'
import ModalLayer from '../../ModalLayer'

// Every rule explanation lives here, so cards and pop-ups can stay short (rules §4.5, §6).
const SECTIONS = [
  ['Win and lose', [
    'Win: break her Stamina to 0 without cumming, or cum inside your own climax window.',
    'Lose: cum anywhere else, or let your own Stamina hit 0.',
    'Both start at 100 Stamina. Leaders and Bond cards add on top.',
  ]],
  ['Your turn', [
    'Energy refills every turn and grows by 1, up to 6. A card costs 1 (C) to 5 (SPR).',
    'Play cards, attack with your awake girls, then End turn.',
    'Thinking too long speeds the device up.',
  ]],
  ['Skills and girls', [
    'Skills act once, then go to the discard pile: Galleries, flipped Scenes (Calm, Shift, Dare) and Hall of Fame powers.',
    'Girls (Scenes, Cosplay, Collabs) stay on the board, up to 4 per side.',
    'A new girl is warming up: she can Cover at once and attacks from your next turn.',
  ]],
  ['Attacking', [
    'Click an awake girl, then her portrait or one of her girls.',
    'Two girls hit each other at the same time.',
  ]],
  ['Cover', [
    'When she attacks, Cover with one of your girls or let the hit land on you.',
    'Your girl flustered: the rest goes through to you. She stays: Heated, next attack ×1.5.',
    'She Covers your attacks too.',
    'Counter cards play from your hand into her attack, with energy you kept from your turn.',
  ]],
  ['Composure', [
    'A girl\'s bar. Hits drain it, and every attack she makes drains it too.',
    'At 0 she\'s flustered and leaves the board.',
    'Shy and dandere fluster ×1.5, tsundere ×1.25, cold and kuudere ×0.5.',
  ]],
  ['Edge', [
    'During her attack: uses a block, the rest of the hit is halved. No blocks left: you beg.',
    'On your turn: the device slows, but you lose 1 energy.',
    'During your own card: its damage is halved.',
    'During a Dare: the Dare fails and she gets a free hit.',
  ]],
  ['Climax windows', [
    'Her Stamina under 25: press Climax to open yours for 20 s. Cum in it and you win.',
    'Edge in your window first ("holding it") and the cum hits harder.',
    'Your Stamina low: she opens hers at full speed. Survive it and she takes 15.',
    'A Hall of Fame card in hand can cancel her window (Crown Clash).',
  ]],
  ['Taunts', [
    'One per turn. Works: she gets soft, horny or angry, sometimes with damage.',
    'Fails: you lose 3 Stamina. Backfires: she milks you at full speed.',
  ]],
  ['After the match', [
    'You came: she keeps milking, Leave unlocks after 30 s.',
    'Your Stamina hit 0: Ruin. She drives you up, hit Cum when you cum and she stops dead. 2 rounds, 3 if she\'s cruel.',
    'Win: her best content plays as your reward, plus a card from her deck and credits.',
  ]],
  ['Edge Run', [
    'Solo. Each turn pick 1 of 3 cards; its content builds Heat.',
    'Edge to bank Heat × how close you are: ×1 at 50, ×1.5 at 90, ×2 at 98.',
    'Heat 100 overloads: unbanked Heat is gone and the device runs full speed for 10 s. Three overloads end the run.',
    'A HOF card opens the cum window from Heat 70. Cum in it to double your score. Cum anywhere else ends the run with what you banked.',
  ]],
]

const TERMS = [
  ['Leader', 'Sits outside the deck. Same creator cards +%, plus its style'],
  ['Vigor', 'Leader style: extra Stamina'], ['Fierce', 'Leader style: every card hits harder'],
  ['Guard', 'Leader style: extra blocks, plus Stamina on a strong Leader'], ['Tease', 'Leader style: longer climax window, plus a little Stamina'],
  ['Gentle · Naughty · Brutal', 'Difficulty: her hits, your blocks, how well she plays and the device speed cap'],
  ['Bond cards', 'Up to 3 per deck, never drawn. Each gives Stamina, blocks or climax seconds'],
  ['Last Stand', 'A HOF card in hand saves you at 1 Stamina once'],
  ['Crown Clash', 'A HOF card cancels her climax window'],
  ['Prestige', 'Rainbow card: hits harder'], ['Mirror ×2', 'Her own card used against her'],
  ['Super effective', 'Her card matches your taste: ×1.5'], ['Sudden death', 'From round 13 both sides bleed'],
  ['Crowns', 'Her Hall of Fame crowns make her stronger'], ['Rematch', 'Every win makes her next fight harder'],
]

const KEYWORDS = [
  ['Bratty', 'Must be attacked first'], ['Insatiable', 'Attacks twice'], ['Eager', 'No warm-up'],
  ['Tough', '+4 Composure'], ['Exhibitionist', '+1 attack per girl beside her'], ['Squirt', 'Flustered: enemy girls −4'],
  ['Seductive', 'Covering: attacker −3 more'], ['Edging', 'Holds at 1 once'], ['Yuri', '+3 attack with another girl out'],
  ['Relentless', 'Can\'t be Covered'], ['Thick', '+3 vs girls'], ['Unflappable', 'Attacking costs nothing'],
]

export function HowToPlayBody() {
  const t = useT()
  return (
    <section>
      {SECTIONS.map(([title, lines]) => (
        <div key={title} className="block">
          <h3>{t(title)}</h3>
          {lines.map(line => <p key={line}>{t(line)}</p>)}
        </div>
      ))}
      <div className="block wide">
        <h3>{t('Terms')}</h3>
        <dl className="two">{TERMS.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}</dl>
      </div>
      <div className="block wide">
        <h3>{t('Keywords')}</h3>
        <dl>{KEYWORDS.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}</dl>
      </div>
    </section>
  )
}

export default function HowToPlay({ className = 'arena-icon-btn' }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return undefined
    const key = e => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open])
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} data-tip={t('How to play')} aria-label={t('How to play')}>
        <HelpCircle size={18} />
      </button>
      {open && (
        <ModalLayer>
          <div className="arena-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false) }}>
            <div className="arena-modal arena-root arena-howto" role="dialog" aria-modal="true">
              <header>
                <h2>{t('How to play')}</h2>
                <button type="button" className="arena-icon-btn" onClick={() => setOpen(false)} aria-label={t('Close')}><X size={18} /></button>
              </header>
              <HowToPlayBody />
            </div>
          </div>
        </ModalLayer>
      )}
    </>
  )
}
