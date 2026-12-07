// Arena sound effects (rules §10.10). Synthesized with Web Audio, so there are
// no sound files to ship. One setting turns all of it off.
const KEY = 'vault_arena_sound'
let ctx = null

export function soundOn() {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}

export function setSoundOn(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private window */ }
}

function audio() {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return null
    ctx = new Ctx()
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(ac, { freq, dur, type = 'sine', gain = 0.2, at = 0, slideTo = null }) {
  const start = ac.currentTime + at
  const osc = ac.createOscillator()
  const amp = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur)
  amp.gain.setValueAtTime(gain, start)
  amp.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  osc.connect(amp).connect(ac.destination)
  osc.start(start)
  osc.stop(start + dur + 0.02)
}

function noise(ac, { dur, gain = 0.3, cutoff = 1200, at = 0 }) {
  const start = ac.currentTime + at
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
  const src = ac.createBufferSource()
  const filter = ac.createBiquadFilter()
  const amp = ac.createGain()
  src.buffer = buffer
  filter.type = 'lowpass'
  filter.frequency.value = cutoff
  amp.gain.value = gain
  src.connect(filter).connect(amp).connect(ac.destination)
  src.start(start)
}

const SOUNDS = {
  slam: ac => { noise(ac, { dur: 0.12, gain: 0.35, cutoff: 900 }); tone(ac, { freq: 90, dur: 0.16, gain: 0.4 }) },
  hit: ac => tone(ac, { freq: 150, dur: 0.2, type: 'triangle', gain: 0.35, slideTo: 60 }),
  heartbeat: ac => { tone(ac, { freq: 55, dur: 0.13, gain: 0.5 }); tone(ac, { freq: 48, dur: 0.13, gain: 0.4, at: 0.18 }) },
  survived: ac => { tone(ac, { freq: 660, dur: 0.12, gain: 0.18 }); tone(ac, { freq: 990, dur: 0.22, gain: 0.18, at: 0.12 }) },
  fail: ac => tone(ac, { freq: 240, dur: 0.35, type: 'sawtooth', gain: 0.12, slideTo: 110 }),
  win: ac => [523, 659, 784, 1047].forEach((f, i) => tone(ac, { freq: f, dur: 0.25, gain: 0.16, at: i * 0.11 })),
  lose: ac => [392, 330, 262].forEach((f, i) => tone(ac, { freq: f, dur: 0.32, type: 'triangle', gain: 0.16, at: i * 0.16 })),
  ruined: ac => { noise(ac, { dur: 0.45, gain: 0.4, cutoff: 600 }); tone(ac, { freq: 70, dur: 0.5, gain: 0.35, slideTo: 35 }) },
  taunt: ac => tone(ac, { freq: 440, dur: 0.1, type: 'square', gain: 0.08, slideTo: 620 }),
  card: ac => { noise(ac, { dur: 0.06, gain: 0.18, cutoff: 2400 }); tone(ac, { freq: 520, dur: 0.07, type: 'triangle', gain: 0.07 }) },
  uncard: ac => tone(ac, { freq: 380, dur: 0.08, type: 'triangle', gain: 0.06, slideTo: 240 }),
}

export function playSound(name) {
  if (!soundOn()) return
  try {
    const ac = audio()
    if (ac && SOUNDS[name]) SOUNDS[name](ac)
  } catch { /* audio blocked; the game carries on silently */ }
}

// Which sound a batch of server events makes (the loudest one wins).
const EVENT_SOUND = [
  ['win', 'win'], ['loss', 'lose'], ['dare_failed', 'fail'], ['dare_survived', 'survived'],
  ['window_survived', 'survived'], ['taunt', 'taunt'], ['damage', 'hit'], ['play', 'slam'],
]

export function soundForEvents(events) {
  const names = new Set((events || []).map(e => e.event))
  const hit = EVENT_SOUND.find(([event]) => names.has(event))
  return hit ? hit[1] : null
}
