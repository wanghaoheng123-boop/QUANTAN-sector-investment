'use client'

/**
 * MetricTooltip — info-icon tooltip with metric definition + how-to-use.
 *
 * Phase 12 Sprint 1 follow-up: Addresses the "users don't know what they're looking at"
 * complaint. Hover, focus or a tap shows definition, range, trader guidance, and source citation.
 *
 * Q-265: a tap used to open and close it at once, because the mouseenter and the focus that a browser
 * sends with a tap opened it and the click toggled it. The text now stands outside the page's boxes:
 * inside them it was cut off, ran off the screen, and took over the capitals of a tile.
 *
 * Usage:
 *   <MetricTooltip metricKey="rsi" />
 *   <span>RSI: 72</span><MetricTooltip metricKey="rsi" />
 *
 * Or inline custom tooltip:
 *   <MetricTooltip label="Custom" content="My explanation" />
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import { getMetric, type MetricMeta } from '@/lib/metricGlossary'

/** Room between the text and the edge of the window, in px. */
const EDGE = 8

interface Props {
  /** Lookup key in METRIC_GLOSSARY */
  metricKey?: string
  /** Inline label override (when metricKey is not in the glossary) */
  label?: string
  /** Custom content override */
  content?: string
  /** Compact (smaller icon) */
  compact?: boolean
}

export function MetricTooltip({ metricKey, label, content, compact = false }: Props) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const icon = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLSpanElement>(null)
  /** What a pointer found when it went down on the icon. Its focus opens the text before its click comes. */
  const press = useRef<{ mouse: boolean; open: boolean } | null>(null)

  const isInside = (t: EventTarget | null) => [icon, box].some((r) => r.current?.contains(t as Node | null))

  useEffect(() => {
    if (!open) return
    const onAway = (e: PointerEvent) => { if (!isInside(e.target)) setOpen(false) }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // After a click on the text the keyboard goes on from the icon, not from the top of the page. Its focus opens the text.
      if (box.current?.contains(document.activeElement)) icon.current?.focus()
      setOpen(false)
    }
    document.addEventListener('pointerdown', onAway)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('pointerdown', onAway)
      document.removeEventListener('keydown', onEsc)
    }
  }, [open])

  // Above the icon when it fits there, else on the side with more room, and never past the window.
  useLayoutEffect(() => {
    if (!open) return
    const place = (e?: Event) => {
      if (!icon.current || !box.current) return
      // The target of a resize is the window, which is no Node.
      if (e?.target instanceof Node && box.current.contains(e.target)) return
      const { style } = box.current
      const text = box.current.firstElementChild!
      const readTo = text.scrollTop // Lost when the text gets its full height for a moment.
      const at = icon.current.getBoundingClientRect()
      style.maxHeight = ''
      const { width, height } = box.current.getBoundingClientRect()
      const above = at.top - EDGE
      const below = window.innerHeight - at.bottom - EDGE
      const isAbove = height <= above || above >= below
      const right = document.documentElement.clientWidth - width - EDGE
      style.left = `${Math.max(EDGE, Math.min(at.left + at.width / 2 - width / 2, right))}px`
      style.maxHeight = `${isAbove ? above : below}px`
      style.top = `${isAbove ? at.top - Math.min(height, above) : at.bottom}px`
      text.scrollTop = readTo
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  const meta: MetricMeta | null = metricKey ? getMetric(metricKey) : null
  const displayLabel = meta?.label ?? label ?? metricKey ?? 'Metric'

  // Fall back to content prop when no glossary entry
  if (!meta && !content) {
    return null
  }

  const iconSize = compact ? 'w-3 h-3' : 'w-3.5 h-3.5'

  return (
    <span
      className="inline-flex items-center"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true) }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(false) }}
      onBlur={(e) => { if (!isInside(e.relatedTarget)) setOpen(false) }}
    >
      <button
        ref={icon}
        type="button"
        onPointerDown={(e) => { press.current = { mouse: e.pointerType === 'mouse', open } }}
        onClick={(e) => {
          // Tooltip lives inside Links/cards — don't navigate or submit on click.
          e.stopPropagation()
          e.preventDefault()
          // A mouse has opened it by pointing, so its click changes nothing.
          // `detail` is 0 for the keyboard, also when a press before it ended somewhere else.
          const p = e.detail ? press.current : null
          press.current = null
          setOpen(p ? p.mouse || !p.open : !open)
        }}
        onFocus={() => setOpen(true)}
        className="text-slate-400 hover:text-cyan-400 transition-colors focus:outline-none focus:ring-1 focus:ring-cyan-500 rounded ml-1"
        aria-label={`Explain ${displayLabel}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
      >
        {/* Phase 14 wave 24 Pattern D: aria-hidden on decorative icon so the
            button's aria-label is the only announced text. */}
        <Info className={iconSize} aria-hidden="true" />
      </button>
      {open && createPortal(
        // The padding closes the gap to the icon, so the mouse can move onto the text.
        <span
          ref={box}
          id={id}
          role="tooltip"
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          // Tab goes on from the icon.
          onKeyDown={(e) => { if (e.key === 'Tab') icon.current?.focus() }}
          className="fixed z-[210] flex w-72 max-w-[calc(100vw-1rem)] flex-col py-2 focus:outline-none"
        >
          <span className="block min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-cyan-500/30 bg-slate-900/98 px-3 py-2.5 text-left shadow-2xl backdrop-blur-md">
          <span className="block text-cyan-300 text-xs font-semibold tracking-wide mb-1">{displayLabel}</span>
          {meta ? (
            <>
              <span className="block text-[11px] text-slate-300 leading-relaxed mb-1.5">{meta.definition}</span>
              <span className="block text-[10.5px] text-slate-400 mb-1">
                <span className="text-slate-400 font-medium">Range: </span>{meta.range}
              </span>
              <span className="block text-[10.5px] text-amber-200/90 leading-relaxed mt-1.5 pt-1.5 border-t border-slate-700/50">
                <span className="text-amber-400 font-medium">How to use: </span>{meta.howToUse}
              </span>
              {meta.source && (
                <span className="block text-[9.5px] text-slate-400 mt-1.5 italic">Source: {meta.source}</span>
              )}
            </>
          ) : (
            <span className="block text-[11px] text-slate-300 leading-relaxed">{content}</span>
          )}
          </span>
        </span>,
        document.body,
      )}
    </span>
  )
}

export default MetricTooltip
