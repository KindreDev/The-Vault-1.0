import { useEffect, useState } from 'react'
import { Crown, Droplets, Flag, Flame, Hand, MessageCircleHeart, SkipForward } from 'lucide-react'
import { ClashPicker } from './HofPicker'
import { useT } from '../../../i18n'

const TAUNT_LABEL = { praise: 'Praise', tease: 'Tease', provoke: 'Provoke', flirt: 'Flirt dirty' }
// What a taunt does when it works (a failed one costs you 3 Stamina).
const TAUNT_HINT = { praise: 'Makes her soft', tease: 'Horny, 8 damage', flirt: 'Horny, 5 damage', provoke: 'Angry: milks harder, hits weaker' }

// One word under Edge and Cum: what a press does right now (rules §6.12).
function pressHints(state) {
  const p = state.pending
  if (state.phase === 'ended') return [null, null]
  if (p?.kind === 'dare') return ['Fails the Dare', 'You lose']
  if (p?.kind === 'window' && p.by === 'player') return [p.held ? null : 'Hold it', 'You win']
  if (p?.kind === 'window' || p?.kind === 'milk' || p?.by === 'her') {
    if (p.cut_from != null || p.cut) return [null, 'You lose']
    return [state.player.blocks > 0 ? 'Block' : 'Beg', 'You lose']
  }
  if (p?.by === 'player') return ['Halves it', 'You lose']
  if (state.phase === 'player') return ['−1 energy', 'You lose']
  return [null, 'You lose']
}

// End turn, on the playmat's right edge between the two halves (Hearthstone's
// spot). Pulses when you have nothing left to play or attack with.
export function EndTurnButton({ state, busy, onEndTurn }) {
  const t = useT()
  if (state.phase === 'ended') return null
  const yourTurn = state.phase === 'player' && !state.pending
  const canEnd = yourTurn && !busy
  const noMoves = canEnd && !(state.playable || []).length && !(state.attackers || []).length
  return (
    <button type="button" className={`arena-gbtn end arena-endturn ${canEnd ? 'ready' : ''} ${noMoves ? 'done' : ''} ${yourTurn ? '' : 'theirs'}`}
      onClick={onEndTurn} disabled={!canEnd}>
      <SkipForward size={22} /><span>{yourTurn ? t('End turn') : t('Her turn')}</span>
    </button>
  )
}

// The control pad beside your portrait: Edge and Cum as big round buttons (they
// always work, rules §3, and glow when pressing them matters), Taunt, Climax and
// Give up as small round ones, Crown Clash above when it is possible.
export default function ActionBar({ state, faces, busy, onEdge, onCum, onSurrender, onClimax, onTaunt, onClash, confirmSurrender }) {
  const t = useT()
  const [tauntOpen, setTauntOpen] = useState(false)
  const [clashOpen, setClashOpen] = useState(false)
  const pending = state.pending
  const ended = state.phase === 'ended'
  const herWindow = pending?.kind === 'window' && pending.by === 'her'
  const yourWindow = pending?.kind === 'window' && pending.by === 'player'
  const edgeGlow = (pending?.by === 'her' && state.player.blocks > 0) || (yourWindow && !pending.held) || herWindow
  const yourTurn = state.phase === 'player' && !pending
  const canClimax = state.can_open_window && !busy
  const canTaunt = yourTurn && !busy && !state.player.taunted && (state.player.taunts || []).length > 0
  useEffect(() => { if (!canTaunt) setTauntOpen(false) }, [canTaunt])
  useEffect(() => { if (!state.can_clash) setClashOpen(false) }, [state.can_clash])
  const [edgeHint, rawCumHint] = pressHints(state)
  const cumHint = state.tutorial && rawCumHint === 'You lose' ? 'Would lose' : rawCumHint
  return (
    <div className="arena-pad">
      {state.can_clash && (
        <div className="arena-pop-anchor arena-pad-clash">
          <button type="button" className="arena-gbtn clash glow" onClick={() => setClashOpen(o => !o)}>
            <Crown size={20} /><span>{t('Crown Clash')}</span>
          </button>
          {clashOpen && <ClashPicker state={state} faces={faces} busy={busy} onClash={onClash} onClose={() => setClashOpen(false)} />}
        </div>
      )}
      {!ended && (
        <div className="arena-pad-small">
          <div className="arena-pop-anchor arena-taunt-anchor">
            <button type="button" className={`arena-sbtn round ${tauntOpen ? 'on' : ''}`} disabled={!canTaunt} onClick={() => setTauntOpen(o => !o)}
              data-tip={state.player.taunted ? t('One taunt per turn') : t('Taunt her. If it fails you lose 3 Stamina')} aria-label={t('Taunt')}>
              <MessageCircleHeart size={22} /><span>{t('Taunt')}</span>
            </button>
            {tauntOpen && (
              <div className="arena-taunts" role="menu">
                {state.player.taunts.map((option, i) => (
                  <button key={i} type="button" role="menuitem" onClick={() => { setTauntOpen(false); onTaunt(i) }}>
                    <b>{t(TAUNT_LABEL[option.kind])}</b>
                    <span>“{t(option.text)}”</span>
                    <small>{t(TAUNT_HINT[option.kind])}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className={`arena-sbtn round climax ${canClimax ? 'glow' : ''}`} onClick={onClimax} disabled={!canClimax}
            data-tip={canClimax ? t('Open your climax window') : t('When she is under {n} Stamina', { n: state.window_at })} aria-label={t('Climax')}>
            <Flame size={22} /><span>{t('Climax')}</span>
          </button>
          <button type="button" className={`arena-sbtn round ${confirmSurrender ? 'danger' : ''}`} onClick={onSurrender} disabled={busy}
            data-tip={t('Surrender')} aria-label={t('Give up')}>
            <Flag size={20} /><span>{confirmSurrender ? t('Sure?') : t('Give up')}</span>
          </button>
        </div>
      )}
      <div className="arena-pad-big">
        <button type="button" className={`arena-gbtn round edge ${edgeGlow ? 'glow' : ''}`} onClick={onEdge} data-tip={t('Edge (E)')}>
          <Hand size={26} /><span>{t('Edge')}</span>{edgeHint && <small>{t(edgeHint)}</small>}<kbd>E</kbd>
        </button>
        <button type="button" className={`arena-gbtn round cum ${yourWindow ? 'glow' : ''}`} onClick={onCum} data-tip={t('Cum (C): I am cumming right now')}>
          <Droplets size={26} /><span>{t('Cum')}</span>{cumHint && <small>{t(cumHint)}</small>}<kbd>C</kbd>
        </button>
      </div>
    </div>
  )
}
