import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cpu, Gauge, OctagonX, Play, Plug, Settings2, Zap } from 'lucide-react'
import { useT } from '../../i18n'
import { bindingToDisplay } from '../../lib/hotkeys'
import { ARENA_RHYTHMS, ARENA_ZONES, useDeviceStore } from '../../store/deviceStore'
import { useVaultStore } from '../../store/vault'
import { ZONE_RANGE, arenaDevice } from './arenaDevice'
import './arena.css'
import './deviceSetup.css'

const ZONE_LABEL = { tip: 'Tip', upper: 'Upper', middle: 'Middle', base: 'Base', full: 'Full shaft' }
const RHYTHM_LABEL = { steady: 'Steady', waves: 'Waves', bursts: 'Bursts', slow_tease: 'Slow tease' }
const PROVIDER_LABEL = { intiface: 'Intiface', handy: 'The Handy', serial: 'SR1 / serial' }
const CAPS = [['Gentle', 0.6], ['Naughty', 0.85], ['Brutal', 1]]
const TEST_MS = 5000
// Little line drawings of each rhythm (x 0–48, y 0–20).
const RHYTHM_PATH = {
  steady: 'M0 10 L6 3 L12 17 L18 3 L24 17 L30 3 L36 17 L42 3 L48 10',
  waves: 'M0 10 L4 8 L8 12 L12 4 L16 16 L20 2 L24 18 L28 4 L32 16 L36 8 L40 12 L44 9 L48 10',
  bursts: 'M0 10 L3 3 L6 17 L9 3 L12 17 L15 10 L24 10 L27 3 L30 17 L33 3 L36 17 L39 10 L48 10',
  slow_tease: 'M0 16 C8 16 10 4 18 4 C26 4 26 16 34 16 C40 16 42 6 48 6',
}

// Runs one pattern for a few seconds so the player can feel the limits.
function useDeviceTest() {
  const [testing, setTesting] = useState(null)
  const timer = useRef(null)
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); arenaDevice.stop() } }, [])
  const run = (name, speed, ceiling = 1) => {
    if (arenaDevice.running && !timer.current) return
    clearTimeout(timer.current)
    arenaDevice.start(ceiling)
    arenaDevice.ceiling = ceiling
    arenaDevice.set({ speed, zone: 'full', rhythm: 'steady', label: 'Test' })
    setTesting(name)
    timer.current = setTimeout(() => {
      timer.current = null
      arenaDevice.stop()
      setTesting(null)
    }, TEST_MS)
  }
  return { testing, run }
}

// The speed band as a bar: your min–max, the part this difficulty cuts off, and the caps.
function SpeedBar({ min, max, ceiling, showCaps = false }) {
  const t = useT()
  const scale = 300
  const top = Math.max(min, max * ceiling)
  return (
    <div className="adv-bar speed">
      <i className="band" style={{ left: `${(min / scale) * 100}%`, width: `${((top - min) / scale) * 100}%` }} />
      {ceiling < 1 && <i className="cut" style={{ left: `${(top / scale) * 100}%`, width: `${((max - top) / scale) * 100}%` }} />}
      {showCaps && CAPS.map(([name, cap]) => (
        <span key={name} className="cap" style={{ left: `${((min + (max - min) * cap) / scale) * 100}%` }} data-tip={t(name)} />
      ))}
    </div>
  )
}

// The stroke window as a bar from 0 (base) to 100 (tip).
function StrokeBar({ bottom, top }) {
  return (
    <div className="adv-bar stroke">
      <i className="band" style={{ left: `${bottom}%`, width: `${top - bottom}%` }} />
    </div>
  )
}

function ZoneMeter({ zone }) {
  const [lo, hi] = ZONE_RANGE[zone] || [0, 100]
  return <span className="adv-zone-meter"><i style={{ bottom: `${lo}%`, height: `${hi - lo}%` }} /></span>
}

function RhythmLine({ rhythm }) {
  return <svg className="adv-rhythm" viewBox="0 0 48 20" aria-hidden="true"><path d={RHYTHM_PATH[rhythm]} /></svg>
}

function Chips({ group, keys, labels, value, onToggle }) {
  const t = useT()
  return (
    <div className="adv-chips">
      {keys.map(k => (
        <button key={k} type="button" className={value[k] ? 'on' : ''} disabled={!onToggle} onClick={onToggle ? () => onToggle(group, k) : undefined}
          aria-pressed={!!value[k]}>
          {group === 'zones' ? <ZoneMeter zone={k} /> : <RhythmLine rhythm={k} />}
          <span>{t(labels[k])}</span>
        </button>
      ))}
    </div>
  )
}

function TestButtons({ connected, testing, run, ceiling }) {
  const t = useT()
  const button = (name, speed, label) => (
    <button type="button" className={`adv-test ${testing === name ? 'running' : ''}`} disabled={!connected || !!testing}
      onClick={() => run(name, speed, ceiling)} data-tip={connected ? undefined : t('Connect a device first')} style={{ '--test-ms': `${TEST_MS}ms` }}>
      <i className="fill" />
      {name === 'fast' ? <Zap size={18} /> : <Play size={18} />}
      <span>{testing === name ? t('Testing…') : t(label)}</span>
    </button>
  )
  return <div className="adv-tests">{button('slow', 0, 'Test slowest')}{button('fast', 1, 'Test fastest')}</div>
}

function Header({ connected, provider, compact }) {
  const t = useT()
  return (
    <header className="adv-head">
      <span className="adv-gem"><Cpu size={20} /></span>
      <div className="adv-title">
        <b>{t('Device')}</b>
        <span className="adv-status"><i className="dot" />
          {connected ? t('Connected: {name}', { name: PROVIDER_LABEL[provider] || provider }) : t('Not connected. The match runs screen only.')}
        </span>
      </div>
      <div className="adv-head-actions">
        {!connected && <Link to="/device-control" className="adv-link"><Plug size={16} /> {t('Connect')}</Link>}
        {compact && <Link to="/settings?tab=session&open=arena" className="adv-icon" data-tip={t('Change the device setup in Settings')} aria-label={t('Change the device setup in Settings')}><Settings2 size={18} /></Link>}
      </div>
    </header>
  )
}

function Slider({ label, value, min, max, unit, onChange }) {
  const pct = ((value - min) / Math.max(1, max - min)) * 100
  return (
    <label className="adv-slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} style={{ '--pct': `${pct}%` }} onChange={e => onChange(Number(e.target.value))} />
      <b>{value}{unit}</b>
    </label>
  )
}

// The global emergency stop hotkey (Settings → Hotkeys), shown where the device is set up.
function StopKey() {
  const t = useT()
  const key = useVaultStore(s => s.hotkeys?.device_stop)
  return (
    <p className="adv-cap adv-stop">
      <OctagonX size={18} />
      {key ? t('Emergency stop: {key}, works anywhere in the Vault.', { key: bindingToDisplay(key) })
        : t('No emergency stop key set. Set one in Settings → Hotkeys.')}
    </p>
  )
}

// Device setup (rules §2). Full form in Settings; `compact` is the quick check
// before a match: connection, a picture of the limits and the two test strokes.
export default function ArenaDeviceSetup({ compact = false, ceiling = 1 }) {
  const t = useT()
  const setup = useDeviceStore(s => s.arenaDevice)
  const setSetup = useDeviceStore(s => s.setArenaDevice)
  const status = useDeviceStore(s => s.status)
  const provider = useDeviceStore(s => s.provider)
  const connected = status === 'connected'
  const { testing, run } = useDeviceTest()
  const toggle = (group, key) => {
    const next = { ...setup[group], [key]: !setup[group][key] }
    if (!Object.values(next).some(Boolean)) return   // keep at least one
    setSetup({ [group]: next })
  }
  const top = Math.round(Math.max(setup.minSpm, setup.maxSpm * ceiling))

  if (compact) {
    return (
      <div className={`arena-root adv compact ${connected ? 'on' : 'off'}`}>
        <Header connected={connected} provider={provider} compact />
        <div className="adv-grid">
          <div className="adv-tile">
            <small>{t('Speed')}</small>
            <SpeedBar min={setup.minSpm} max={setup.maxSpm} ceiling={ceiling} />
            <span><b>{setup.minSpm}–{top}</b> {t('spm')}</span>
          </div>
          <div className="adv-tile">
            <small>{t('Stroke')}</small>
            <StrokeBar bottom={setup.strokeBottom} top={setup.strokeTop} />
            <span><b>{setup.strokeBottom}–{setup.strokeTop}</b>%</span>
          </div>
          <div className="adv-tile wide"><small>{t('Zones')}</small><Chips group="zones" keys={ARENA_ZONES} labels={ZONE_LABEL} value={setup.zones} onToggle={toggle} /></div>
          <div className="adv-tile wide"><small>{t('Rhythms')}</small><Chips group="rhythms" keys={ARENA_RHYTHMS} labels={RHYTHM_LABEL} value={setup.rhythms} onToggle={toggle} /></div>
        </div>
        {ceiling < 1 && <p className="adv-cap"><Gauge size={18} /> {t('This difficulty caps the device at {n}% of your max speed.', { n: Math.round(ceiling * 100) })}</p>}
        <TestButtons connected={connected} testing={testing} run={run} ceiling={ceiling} />
        <StopKey />
      </div>
    )
  }

  return (
    <div className={`arena-root adv full ${connected ? 'on' : 'off'}`}>
      <Header connected={connected} provider={provider} />
      <div className="adv-grid two">
        <div className="adv-tile">
          <small>{t('Speed')}</small>
          <Slider label={t('Slowest')} value={setup.minSpm} min={5} max={200} unit={` ${t('spm')}`}
            onChange={v => setSetup({ minSpm: v, maxSpm: Math.max(setup.maxSpm, v + 5) })} />
          <Slider label={t('Fastest')} value={setup.maxSpm} min={setup.minSpm + 5} max={300} unit={` ${t('spm')}`}
            onChange={v => setSetup({ maxSpm: v })} />
          <SpeedBar min={setup.minSpm} max={setup.maxSpm} ceiling={1} showCaps />
          <div className="adv-caps">
            {CAPS.map(([name, cap]) => <span key={name}><b>{t(name)}</b> {Math.round(Math.max(setup.minSpm, setup.maxSpm * cap))} {t('spm')}</span>)}
          </div>
        </div>
        <div className="adv-tile">
          <small>{t('Stroke')}</small>
          <Slider label={t('Bottom')} value={setup.strokeBottom} min={0} max={setup.strokeTop - 10} unit="%"
            onChange={v => setSetup({ strokeBottom: v })} />
          <Slider label={t('Top')} value={setup.strokeTop} min={setup.strokeBottom + 10} max={100} unit="%"
            onChange={v => setSetup({ strokeTop: v })} />
          <StrokeBar bottom={setup.strokeBottom} top={setup.strokeTop} />
          <div className="adv-caps"><span>{t('Base')}</span><span>{t('Tip')}</span></div>
        </div>
        <div className="adv-tile wide">
          <small>{t('Zones the Arena may use')}</small>
          <Chips group="zones" keys={ARENA_ZONES} labels={ZONE_LABEL} value={setup.zones} onToggle={toggle} />
        </div>
        <div className="adv-tile wide">
          <small>{t('Rhythms the Arena may use')}</small>
          <Chips group="rhythms" keys={ARENA_RHYTHMS} labels={RHYTHM_LABEL} value={setup.rhythms} onToggle={toggle} />
        </div>
      </div>
      <p className="adv-cap">
        <Gauge size={18} /> {t('Full speed is your max speed times the difficulty limit: Gentle 60%, Naughty 85%, Brutal 100%. Anything switched off is never used.')}
      </p>
      <TestButtons connected={connected} testing={testing} run={run} ceiling={1} />
      <StopKey />
    </div>
  )
}
