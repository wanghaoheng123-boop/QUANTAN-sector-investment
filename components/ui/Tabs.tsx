'use client'

/**
 * Tabs — the WAI-ARIA Authoring Practices "Tabs" pattern, once.
 * https://www.w3.org/WAI/ARIA/apg/patterns/tabs/
 *
 * `Tabs` is the row of tabs with its panels under it. `TabList` is the row alone, for a page
 * that puts its panels elsewhere; there `tabPanelProps` ties a panel to its tab.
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

type TabListProps<K extends string> = Naming & {
  /** Start of the element ids. `tabPanelProps` needs the same one. */
  base: string
  items: readonly { id: K; label: ReactNode }[]
  value: K
  onValueChange: (id: K) => void
  /** 'automatic' (default): arrows select. 'manual': arrows only move focus. */
  activation?: 'automatic' | 'manual'
  /** Whether the panels of closed tabs are on the page, too. If not, only the open tab names one. */
  hasAllPanels?: boolean
  /** For a list that looks different: these replace the classes of the list and of a tab. */
  listClassName?: string
  tabClassName?: (isSelected: boolean) => string
}

// By index, not by item id: see the IDREF note in the header.
const tabId = (base: string, index: number) => `${base}-tab-${index}`
const panelId = (base: string, index: number) => `${base}-panel-${index}`

/** What makes an element the panel of the tab `id`. */
export function tabPanelProps<K extends string>(base: string, items: readonly { id: K }[], id: K) {
  const index = items.findIndex((item) => item.id === id)
  return { role: 'tabpanel', id: panelId(base, index), 'aria-labelledby': tabId(base, index) } as const
}

export function TabList<K extends string>(props: TabListProps<K>) {
  const {
    base,
    items,
    value,
    onValueChange,
    activation = 'automatic',
    hasAllPanels = false,
    listClassName = 'flex flex-wrap gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800 w-fit',
    tabClassName = (isSelected) =>
      `px-4 py-1.5 min-h-6 text-xs font-medium rounded-md transition-all ${isSelected ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-300'}`,
  } = props
  const tabRefs = useRef(new Map<K, HTMLButtonElement>())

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
    if (activation === 'automatic') onValueChange(target)
  }

  return (
    <div
      // eslint-disable-next-line no-restricted-syntax -- this file is where tabs are made
      role="tablist"
      aria-label={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      className={listClassName}
    >
      {items.map((item, index) => {
        const isSelected = item.id === value
        return (
          <button
            key={item.id}
            ref={(el) => {
              if (el) tabRefs.current.set(item.id, el)
              else tabRefs.current.delete(item.id)
            }}
            type="button"
            // eslint-disable-next-line no-restricted-syntax -- this file is where tabs are made
            role="tab"
            id={tabId(base, index)}
            aria-selected={isSelected}
            aria-controls={isSelected || hasAllPanels ? panelId(base, index) : undefined}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onValueChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={tabClassName(isSelected)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

type TabsProps<K extends string> = Naming & Pick<TabListProps<K>, 'activation' | 'listClassName' | 'tabClassName'> & {
  items: readonly TabItem<K>[]
  /** Controlled selection. */
  value?: K
  /** Uncontrolled initial selection; defaults to the first item. */
  defaultValue?: K
  onValueChange?: (id: K) => void
  className?: string
  panelClassName?: string
}

export function Tabs<K extends string>(props: TabsProps<K>) {
  const { items, value, defaultValue, onValueChange, className = '', panelClassName = '', ...list } = props
  const base = useId()
  const [inner, setInner] = useState<K | undefined>(defaultValue)

  if (items.length === 0) return null

  const requested = value !== undefined ? value : inner
  const selectedId = items.some((i) => i.id === requested) ? (requested as K) : items[0].id

  const select = (id: K) => {
    if (value === undefined) setInner(id)
    onValueChange?.(id)
  }

  return (
    <div className={className}>
      <TabList {...list} base={base} items={items} value={selectedId} onValueChange={select} hasAllPanels />
      {items.map((item) => {
        const isSelected = item.id === selectedId
        return (
          <div
            key={item.id}
            {...tabPanelProps(base, items, item.id)}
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
