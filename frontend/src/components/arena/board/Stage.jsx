import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Swords, Timer } from 'lucide-react'
import { useT } from '../../../i18n'
import ActionPicker from './ActionPicker'
import CoverPrompt from './CoverPrompt'
import { HofPicker } from './HofPicker'
import { cardTitle } from './BoardCard'
import RewardFinish from './RewardFinish'
import { StageCarousel, useFunscriptVideo } from './StageMedia'

const ACTION_LABEL = { calm: 'Calm', shift: 'Shift', dare: 'Dare', overdrive: 'Overdrive Dare' }
const STAMPS = {
  super_effective: 'SUPER EFFECTIVE', mirror_hit: 'MIRROR ×2', dare_survived: 'SURVIVED', dare_failed: 'FAILED',
  window_survived: 'SURVIVED', holding_it: 'HOLDING IT', her_skipped: 'FREE TURN',
  crown_clash: 'CROWN CLASH', last_stand: 'LAST STAND', dethroned_heal: 'SHE REFUSES TO FALL', unblockable: 'UNBLOCKABLE',
}

// Seconds left on a Dare or a climax window, ticking 4× a second.
function useCountdown(endsAt) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!endsAt) return undefined
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [endsAt])
  return endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null
}

function Countdown({ seconds, total }) {
  const r = 26
  const c = 2 * Math.PI * r
  const left = total ? Math.min(1, seconds / total) : 0
  return (
    <div className="arena-ring" aria-label={`${seconds}s`}>
      <svg viewBox="0 0 64 64"><circle cx="32" cy="32" r={r} className="track" />
        <circle cx="32" cy="32" r={r} className="left" strokeDasharray={c} strokeDashoffset={c * (1 - left)} /></svg>
      <span>{seconds}</span>
    </div>
  )
}

function stageLabel(t, pending, pendingCard, faces) {
  const title = cardTitle(pendingCard, faces)
  if (pending.kind === 'milk') return t('She milks you')
  if (pending.kind === 'clash') return `${t('Crown Clash')} · ${title}`
  if (pending.kind === 'hof') return title
  if (pending.kind === 'dare' && pending.action === 'scripted') return `${t('Scripted Dare')} · ${title}`
  if (pending.kind === 'window' && pendingCard) return t('Cum window')
  if (pending.kind === 'window') return pending.by === 'her' ? t('Her climax') : t('Your climax')
  if (pending.kind === 'dare' || pending.kind === 'action') return `${t(ACTION_LABEL[pending.action])} · ${title}`
  return title
}

// One short line at most: only where pressing Edge or Cum changes the outcome.
function stageHint(t, pending, mode) {
  if (pending.kind === 'clash') return t('Cumming still loses')
  if (pending.kind === 'window' && pending.by === 'her') return pending.boost ? t('Boosted · Crown Value {n}', { n: pending.boost }) : t('Hold it')
  if (pending.kind === 'window') return mode === 'run' ? t('Cum now: ×2') : t('Cum now to win')
  if (pending.kind === 'dare' && pending.stage === 'running') return t('No Edge, no Cum')
  return null
}

function stageFiles(state, pending, pendingCard) {
  if (!pending) return []
  if ((pending.kind === 'window' || pending.kind === 'milk') && !pendingCard) return state.her?.best || []
  return pendingCard?.files || []
}

// Two girls fighting (a Cover, or one performer attacking another): the stage
// splits, her card on the left and yours on the right, the attacker playing.
function ClashSplit({ state, faces, pending, hit, onVideo }) {
  const t = useT()
  const otherUid = pending.cover_uid || pending.target
  const attacker = state.cards[pending.uid]
  const other = state.cards[otherUid]
  const attackerSide = (
    <div className="half attacker" key="a">
      <StageCarousel files={attacker?.files || []} index={hit} onVideo={onVideo} />
      <span className="tag">{cardTitle(attacker, faces)} · {t('attacks')}</span>
    </div>
  )
  const otherSide = (
    <div className="half other" key="o">
      {other?.files?.[0] && <div className="still"><img src={other.files[0].is_video ? other.files[0].thumb : (other.files[0].stage || other.files[0].url)} alt="" draggable={false} /></div>}
      <span className="tag">{cardTitle(other, faces)} · {pending.cover_uid ? t('covers') : t('gets attacked')}</span>
    </div>
  )
  return (
    <div className="arena-split">
      {pending.by === 'her' ? [attackerSide, otherSide] : [otherSide, attackerSide]}
      <span className="vs">VS</span>
    </div>
  )
}

// The content stage: whatever is playing, galleries as a sliding carousel,
// with damage pops (rules §10.6). After a win it plays the reward finish.
export default function Stage({ state, faces, pendingCard, hit, fx, endsAt, busy, onChoose, onHofPower, idle,
  finish, finishScripted = true, onFinishFile, onScript, onCover, overlay = false, holding = false }) {
  const t = useT()
  const pending = state.pending
  const seconds = useCountdown(endsAt)
  const side = pending ? (pending.by === 'her' ? 'her' : 'you') : ''
  const special = pending && pending.kind && pending.kind !== 'attack'
  const files = stageFiles(state, pending, pendingCard)
  const hits = pending?.hits || []
  const [video, setVideo] = useState(null)
  const scripted = pending?.kind === 'dare' && pending.action === 'scripted'
  useFunscriptVideo(scripted ? files[hit % Math.max(1, files.length)] : null, video)
  const hint = pending ? stageHint(t, pending, state.mode) : null
  const split = pending?.kind === 'attack' && pending.stage !== 'cover' && (pending.cover_uid || pending.target)
  const pops = (
    <AnimatePresence>
      {fx.map(pop => (
        <motion.div key={pop.id} className={`arena-pop ${pop.flag ? 'flag' : pop.who}`}
          initial={{ opacity: 0, scale: 0.6, y: 10 }} animate={{ opacity: 1, scale: 1, y: -30 }}
          exit={{ opacity: 0, y: -60 }} transition={{ duration: 0.45 }}>
          {pop.flag ? t(STAMPS[pop.flag] || pop.flag) : `−${pop.amount}`}
        </motion.div>
      ))}
    </AnimatePresence>
  )
  // On the battle board the stage is an overlay: it covers the girls only while
  // content plays (or her turn animation holds it back), then the board is back.
  const playing = !holding && (Boolean(finish?.length) || (pending && files.length > 0))
  if (overlay && !playing) return <div className="arena-stage-wrap ghost">{pops}</div>
  return (
    <div className={`arena-stage-wrap ${overlay ? 'overlay' : ''}`}>
      <div className={`arena-stage ${side} ${special ? `k-${pending.kind}` : ''} ${pending?.action ? `a-${pending.action}` : ''} ${finish ? 'finish' : ''}`}>
        {finish?.length ? (
          <RewardFinish files={finish} onFile={onFinishFile} onScript={onScript} scripted={finishScripted} />
        ) : files.length > 0 ? (
          <>
            {split
              ? <ClashSplit state={state} faces={faces} pending={pending} hit={hit} onVideo={setVideo} />
              : <StageCarousel files={files} index={pending.stage === 'cover' ? 0 : hit} onVideo={setVideo} />}
            <div className="label">
              {pending.kind === 'window' ? <Flame size={16} /> : pending.kind === 'dare' ? <Timer size={16} /> : <Swords size={16} />}
              {stageLabel(t, pending, pendingCard, faces)}
              {pending.cut && <b>· {pending.cut === 'block' ? t('Blocked') : pending.cut === 'mercy' ? t('Mercy') : t('Halved')}</b>}
              {pending.flags?.override && <b>· {t('Softened')}</b>}
            </div>
            {hint && <div className="hint">{hint}</div>}
            {seconds != null && <Countdown seconds={seconds} total={pending.seconds} />}
            {hits.length > 1 && (
              <div className="arena-dots">
                {hits.map((_, i) => <i key={i} className={i < hit ? 'done' : i === hit ? 'now' : ''} />)}
              </div>
            )}
            {pending.stage === 'choose' && pendingCard && pending.kind !== 'hof' && (
              <ActionPicker pending={pending} card={pendingCard} busy={busy} onChoose={onChoose} solo={!state.her} />
            )}
            {pending.kind === 'hof' && pending.stage === 'choose' && <HofPicker pending={pending} busy={busy} onPick={onHofPower} />}
            {pending.stage === 'cover' && onCover && <CoverPrompt state={state} faces={faces} busy={busy} onCover={onCover} />}
          </>
        ) : (
          <div className="idle">
            {idle || (state.phase === 'player' ? t('Your turn') : state.phase === 'her' ? t('She is choosing…') : '')}
          </div>
        )}
        {pops}
      </div>
    </div>
  )
}
