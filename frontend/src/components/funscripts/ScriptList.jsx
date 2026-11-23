import React from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useT } from '../../i18n'
import { COLUMN_SORTS } from './scriptModel'

/** Column header. Sortable columns are real buttons wired in render, so they
 *  keep working across tab switches. */
export function ListHead({ sortable = true, sort, direction, onSort }) {
  const t = useT()
  return <div className="fs-list-head">
    <span />
    {COLUMN_SORTS.map(([key, label]) => {
      if (!sortable || !key) return <span key={label}>{t(label)}</span>
      const active = sort === key
      return <button type="button" key={label} className={`fs-sort-heading ${active ? 'is-active' : ''}`}
        aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
        title={active ? t('Sorted {direction} · click to reverse', { direction: t(direction === 'asc' ? 'ascending' : 'descending') }) : t('Sort by {label}', { label: t(label) })}
        onClick={() => onSort(key)}>
        {t(label)}{active && (direction === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
      </button>
    })}
    <span />
  </div>
}
