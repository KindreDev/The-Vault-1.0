import { Cpu, OctagonX } from 'lucide-react'
import { useT } from '../../../i18n'
import { bindingToDisplay } from '../../../lib/hotkeys'
import { useDeviceStore } from '../../../store/deviceStore'
import { useVaultStore } from '../../../store/vault'

const ZONE_BLOCKS = [['tip', 75, 100], ['upper', 50, 75], ['middle', 25, 50], ['base', 0, 25]]
const RHYTHM_LABEL = { steady: 'Steady', waves: 'Waves', bursts: 'Bursts', slow_tease: 'Slow tease' }
const ZONE_LABEL = { tip: 'Tip', upper: 'Upper', middle: 'Middle', base: 'Base', full: 'Full shaft' }
const RHYTHM_PATH = {
  steady: 'M0 10 L80 10',
  waves: 'M0 10 Q10 0 20 10 T40 10 T60 10 T80 10',
  bursts: 'M0 14 L8 14 L10 2 L12 18 L14 2 L16 18 L18 14 L36 14 L38 2 L40 18 L42 2 L44 18 L46 14 L64 14 L66 2 L68 18 L70 14 L80 14',
  slow_tease: 'M0 12 C15 12 15 4 30 4 C45 4 45 12 60 12 L80 12',
}

// Rules §10.3: speed gauge, zone bar (no body silhouette) and the rhythm line.
export default function DevicePanel({ mini = false }) {
  const t = useT()
  const stopKey = useVaultStore(s => s.hotkeys?.device_stop)
  const live = useDeviceStore(s => s.arenaRuntime)
  const status = useDeviceStore(s => s.status)
  const scripted = useDeviceStore(s => s.mode === 'funscript')
  const connected = status === 'connected'
  // A synced funscript (the reward finish) owns the device; the Arena loop is silent.
  const runtime = scripted && connected ? null : live
  const speed = runtime?.held ? 0 : runtime?.speed ?? 0
  const beat = runtime?.spm ? `${(60 / runtime.spm).toFixed(2)}s` : '0s'
  if (mini) {
    // One line in the top bar: dot, speed, zone, rhythm, emergency stop key.
    return (
      <div className={`arena-devmini ${connected ? 'on' : ''}`} data-tip={connected ? t('Device') : t('No device: screen only')}>
        <Cpu size={18} />
        <i className="dot" />
        {connected ? <>
          <span className="spd"><b style={{ width: `${Math.round(speed * 100)}%` }} /></span>
          <strong>{scripted ? t('Her funscript') : runtime?.held ? t('Stopped') : runtime ? `${runtime.spm} ${t('spm')}` : t('Idle')}</strong>
          {runtime && <span>{t(ZONE_LABEL[runtime.zone] || runtime.zone)}</span>}
          {runtime && <svg viewBox="0 0 80 20" className="arena-rhythm"><path d={RHYTHM_PATH[runtime.rhythm] || RHYTHM_PATH.steady} /></svg>}
          {stopKey && <span className="stop" data-tip={t('Emergency stop')}><OctagonX size={16} /> {bindingToDisplay(stopKey)}</span>}
        </> : <span>{t('Screen only')}</span>}
      </div>
    )
  }
  return (
    <div className="arena-panel arena-device">
      <h3><Cpu size={16} /> {t('Device')}
        <span className={`arena-device-dot ${connected ? 'on' : ''}`} data-tip={connected ? t('Connected') : t('Screen only')} />
      </h3>
      <div className="arena-device-body">
        <div className="arena-gauge" data-tip={t('Speed')}>
          <div className="fill" style={{ height: `${Math.round(speed * 100)}%`, animationDuration: beat,
            animationPlayState: runtime && !runtime.held ? 'running' : 'paused' }} />
        </div>
        <div className="arena-zonebar" data-tip={t('Zone')}>
          {ZONE_BLOCKS.map(([zone, lo, hi]) => {
            const lit = runtime && !runtime.held && runtime.zoneMax > lo && runtime.zoneMin < hi
            return <div key={zone} className={lit ? 'lit' : ''}>{t(ZONE_LABEL[zone])}</div>
          })}
        </div>
        <div className="arena-device-info">
          <strong>{scripted && connected ? t('Her funscript') : runtime?.held ? t('Stopped') : runtime ? `${runtime.spm} ${t('spm')}` : t('Idle')}</strong>
          {runtime && <span>{t(ZONE_LABEL[runtime.zone] || runtime.zone)}</span>}
          {runtime && (
            <svg viewBox="0 0 80 20" className="arena-rhythm" aria-label={t(RHYTHM_LABEL[runtime.rhythm])}>
              <path d={RHYTHM_PATH[runtime.rhythm] || RHYTHM_PATH.steady} />
            </svg>
          )}
          {runtime && <span className="arena-muted">{t(RHYTHM_LABEL[runtime.rhythm] || runtime.rhythm)}</span>}
          {runtime?.label && <span className="arena-muted">{t(runtime.label)}</span>}
          {!connected && <span className="arena-muted">{t('No device: screen only')}</span>}
          {connected && live?.yielded && !scripted && <span className="arena-muted">{t('Device stopped by you. Reconnect it to let her back in.')}</span>}
        </div>
      </div>
    </div>
  )
}
