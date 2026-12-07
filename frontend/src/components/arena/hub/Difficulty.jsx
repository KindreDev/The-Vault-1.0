import { Skull } from 'lucide-react'
import { useT } from '../../../i18n'

// Difficulty levels (engine.DIFFICULTY). Ids stay easy/normal/brutal in the API;
// the names are the Vault's own.
export const DIFFICULTIES = [
  { id: 'easy', label: 'Gentle', skulls: 1, ceiling: 0.6,
    lines: [['Her hits', '×0.75'], ['Your blocks', '3'], ['She plays', 'Sloppy'], ['Device up to', '60%'], ['Rewards', '×0.5']] },
  { id: 'normal', label: 'Naughty', skulls: 2, ceiling: 0.85,
    lines: [['Her hits', '×1'], ['Your blocks', '2'], ['She plays', 'Smart'], ['Device up to', '85%'], ['Rewards', '×1']] },
  { id: 'brutal', label: 'Brutal', skulls: 3, ceiling: 1,
    lines: [['Her hits', '×1.3'], ['Your blocks', '1'], ['She plays', 'Ruthless'], ['Device up to', '100%'], ['Rewards', '×2']] },
]
export const DIFF_LABEL = Object.fromEntries(DIFFICULTIES.map(d => [d.id, d.label]))
export const difficultyOf = id => DIFFICULTIES.find(d => d.id === id) || DIFFICULTIES[1]

export function Skulls({ id, size = 20 }) {
  const lit = difficultyOf(id).skulls
  return <span className="skulls">{Array.from({ length: 3 }, (_, i) => <Skull key={i} size={size} className={i < lit ? 'lit' : ''} />)}</span>
}

// The three painted difficulty plates.
export function DifficultyPicker({ value, onChange }) {
  const t = useT()
  return (
    <div className="ah-diffs">
      {DIFFICULTIES.map(d => (
        <button key={d.id} type="button" className={`ah-diff ah-tilt d-${d.id} ${value === d.id ? 'on' : ''}`} onClick={() => onChange(d.id)}
          aria-pressed={value === d.id}>
          <Skulls id={d.id} />
          <b>{t(d.label)}</b>
          <dl>{d.lines.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}</dl>
        </button>
      ))}
    </div>
  )
}
