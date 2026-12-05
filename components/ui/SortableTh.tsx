'use client'

/**
 * SortableTh — a column header a keyboard can sort.
 *
 * Q-161 (diag-ux UX-9, 2026-11-19): LiveSignalsPanel's headers are
 * `<th onClick>` — not focusable, so not operable without a mouse (WCAG 2.1.1
 * Keyboard, 4.1.2 Name, Role, Value). components/backtest/InstrumentTable.tsx
 * already did it right; this is that pattern as a primitive, following the
 * WAI-ARIA APG "Sortable Table" example
 * (https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/):
 *
 *   - `aria-sort` sits on the <th> (ascending | descending | none);
 *   - the control is a real <button type="button"> inside it — focusable by
 *     Tab, activated by Enter and Space natively. No keydown handler: one for
 *     Enter/Space would double-fire against the browser's own activation;
 *   - the button's accessible name is the column label; the direction glyph is
 *     aria-hidden, because aria-sort already carries the state;
 *   - the hit target is at least 24×24 CSS px (WCAG 2.5.8 Target Size).
 *
 * Controlled: the table owns the sort, this reports the next state. The cycle
 * matches every hand-rolled header in the repo today: an unsorted column goes
 * to `firstDirection`, a sorted one flips, and a column never returns to
 * unsorted by being clicked.
 */

import type { ReactNode } from 'react'

export type SortDirection = 'ascending' | 'descending' | 'none'

/** The next aria-sort state when the header is activated. Pure. */
export function nextSortDirection(
  current: SortDirection,
  firstDirection: 'ascending' | 'descending' = 'ascending',
): 'ascending' | 'descending' {
  if (current === 'none') return firstDirection
  return current === 'ascending' ? 'descending' : 'ascending'
}

interface SortableThProps {
  label: string
  sort: SortDirection
  onSortChange: (next: 'ascending' | 'descending') => void
  /** Direction for the first activation of an unsorted column. Default 'ascending'. */
  firstDirection?: 'ascending' | 'descending'
  /** Classes for the <th>, e.g. alignment and padding. */
  className?: string
  /** Rendered after the button, inside the <th> — e.g. a MetricTooltip trigger. */
  children?: ReactNode
}

const GLYPH: Record<SortDirection, string> = { ascending: '↑', descending: '↓', none: '↕' }

export function SortableTh({
  label,
  sort,
  onSortChange,
  firstDirection = 'ascending',
  className = 'px-3 py-2 text-left text-slate-400 uppercase tracking-wider font-medium',
  children,
}: SortableThProps) {
  const active = sort !== 'none'
  return (
    <th scope="col" aria-sort={sort} className={className}>
      <span className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => onSortChange(nextSortDirection(sort, firstDirection))}
          className={`inline-flex items-center gap-1 min-h-6 min-w-6 rounded bg-transparent border-0 p-0 uppercase tracking-wider font-medium hover:text-slate-200 ${
            active ? 'text-cyan-400' : ''
          }`}
        >
          {label}
          <span aria-hidden="true" className={active ? '' : 'opacity-40'}>
            {GLYPH[sort]}
          </span>
        </button>
        {children}
      </span>
    </th>
  )
}

export default SortableTh
