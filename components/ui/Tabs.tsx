'use client'

/**
 * Tabs — the WAI-ARIA Authoring Practices "Tabs" pattern, once.
 * https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
 *
 * Q-161 (diag-ux UX-9, 2026-11-19): tabs were hand-rolled four ways. /backtest
 * and BtcTabBar set role=tab + aria-selected but had no aria-controls, no
 * tabpanel, no roving tabindex and no arrow keys; /sector and /stock each
 * carried a full copy. This is the shared primitive; adoption is Q-168/Q-169.
 *
 * Contract:
 *   - role=tablist (named by `aria-label` or `aria-labelledby` — required),
 *     role=tab on native <button type="button">, role=tabpanel.
 *   - Every tab's aria-controls resolves to exactly ONE IDREF: element ids are
 *     built from the item's INDEX, never its `id` (an id with whitespace would
 *     make aria-controls an IDREF list naming nothing). A panel SHELL is
 *     rendered for every tab and carries `hidden` while inactive, WITHOUT
 *     `panelClassName` — a display utility there (flex/grid/block) out-ranks
 *     Tailwind preflight's [hidden] rule and would un-hide it. Only the selected panel's
 *     content is mounted, so a heavy tab (a chart) costs nothing until shown.
 *   - Roving tabindex: the selected tab is the one Tab stop (0), others -1.
 *   - ArrowLeft/ArrowRight move (wrapping), Home/End jump. In 'automatic'
 *     activation (default) focus and selection move together; in 'manual'
 *     only focus moves and Enter/Space select — native <button> activation,
 *     deliberately not re-implemented (a keydown handler for Enter/Space
 *     double-fires against the browser's own click).
 *   - Controlled (`value` + `onValueChange`) or uncontrolled (`defaultValue`).
 *     A value matching no item falls back to the first item, so the tablist is
 *     never left with no Tab stop.
 *
 * Styling is the /crypto/btc tablist's (BtcTabBar: font-medium, no
 * `capitalize`). /backtest's differs slightly — normal weight, and its labels
 * are lower-case ids shown through `capitalize` — so adopting this there IS a
 * small visual change (medium weight; labels come from `label` as written).
 * Focus ring is the global :focus-visible rule in app/globals.css.
 */

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export interface TabItem<K extends string> {
  id: K
  label: ReactNode
  /** Mounted only while this tab is selected. */
  content: ReactNode
}

type Naming = { 'aria-label': string; 'aria-labelledby'?: never } | { 'aria-label'?: never; 'aria-labelledby': string }

type TabsProps<K extends string> = Naming & {
  items: readonly TabItem<K>[]
  /** Controlled selection. */
  value?: K
  /** Uncontrolled initial selection; defaults to the first item. */
  defaultValue?: K
  onValueChange?: (id: K) => void
  /** 'automatic' (default): arrows select. 'manual': arrows only move focus. */
  activation?: 'automatic' | 'manual'
  className?: string
  panelClassName?: string
  /** For a list that looks different: these replace the classes of the list and of a tab. */
  listClassName?: string
  tabClassName?: (isSelected: boolean) => string
}

export function Tabs<K extends string>(props: TabsProps<K>) {
  const {
    items,
    value,
    defaultValue,
    onValueChange,
    activation = 'automatic',
    className = '',
    panelClassName = '',
    listClassName = 'flex flex-wrap gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800 w-fit',
    tabClassName = (isSelected) =>
      `px-4 py-1.5 min-h-6 text-xs font-medium rounded-md transition-all ${isSelected ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-300'}`,
  } = props
  const base = useId()
  const [inner, setInner] = useState<K | undefined>(defaultValue)
  const tabRefs = useRef(new Map<K, HTMLButtonElement>())

  if (items.length === 0) return null

  const requested = value !== undefined ? value : inner
  const selectedId = items.some((i) => i.id === requested) ? (requested as K) : items[0].id

  // By index, not by item id: see the IDREF note in the header.
  const tabId = (index: number) => `${base}-tab-${index}`
  const panelId = (index: number) => `${base}-panel-${index}`

  const select = (id: K) => {
    if (value === undefined) setInner(id)
    onValueChange?.(id)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    // Alt+ArrowLeft is browser Back, Ctrl/Meta+arrows are OS/browser shortcuts.
    if (e.altKey || e.ctrlKey || e.metaKey) return
    let next: number
    switch (e.key) {
      case 'ArrowRight': next = (index + 1) % items.length; break
      case 'ArrowLeft': next = (index - 1 + items.length) % items.length; break
      case 'Home': next = 0; break
      case 'End': next = items.length - 1; break
      default: return
    }
    e.preventDefault()
    const target = items[next].id
    tabRefs.current.get(target)?.focus()
    if (activation === 'automatic') select(target)
  }

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label={props['aria-label']}
        aria-labelledby={props['aria-labelledby']}
        className={listClassName}
      >
        {items.map((item, index) => {
          const isSelected = item.id === selectedId
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) tabRefs.current.set(item.id, el)
                else tabRefs.current.delete(item.id)
              }}
              type="button"
              role="tab"
              id={tabId(index)}
              aria-selected={isSelected}
              aria-controls={panelId(index)}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => select(item.id)}
              onKeyDown={(e) => onKeyDown(e, index)}
              className={tabClassName(isSelected)}
            >
              {item.label}
            </button>
          )
        })}
      </div>
      {items.map((item, index) => {
        const isSelected = item.id === selectedId
        return (
          <div
            key={item.id}
            role="tabpanel"
            id={panelId(index)}
            aria-labelledby={tabId(index)}
            hidden={!isSelected}
            // APG: make the panel focusable so a panel without focusable
            // content can still be reached from the tablist with Tab.
            tabIndex={isSelected ? 0 : -1}
            className={isSelected ? panelClassName : undefined}
          >
            {isSelected ? item.content : null}
          </div>
        )
      })}
    </div>
  )
}

export default Tabs
