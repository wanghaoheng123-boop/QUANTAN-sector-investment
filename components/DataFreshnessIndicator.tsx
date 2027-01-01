'use client'

/**
 * DataFreshnessIndicator — the badge that says what state a number is in.
 *
 * Phase 12 Sprint 2 (D4): warn traders before they act on a stale quote.
 * Q-101 (2026-09-13): the decision moved to `lib/data/freshness.ts` — this file
 * is now presentation only. Two states were added there; see that module for
 * why, and for the precedence rule, which is the actual safety property.
 *
 * States, and the next action each one implies:
 *   Live      (<10s, session open)   green pulse   — act
 *   ~Xs ago   (10–120s)              amber         — act, knowing the lag
 *   Stale · Xm (>120s in session,    red           — refresh; something is wrong
 *              or a skipped session)
 *   At close  (session shut, stamp   slate         — nothing to do; this IS the
 *              from the latest                       freshest datum that exists
 *              session)
 *   Delayed   (vendor delays the     sky           — nothing to do; inherent to
 *              feed by N minutes)                    the entitlement
 *   Cached · Xm (served from a store) amber        — treat as a stored copy
 *   —         (no timestamp)         grey          — provenance unknown
 *
 * Artifact mode (`mode="artifact" ttlSec={…}`), for a result WE derived:
 *   Computed Xm ago (inside the TTL) slate         — nothing to do
 *   Stale · Xm      (past the TTL)   red           — refresh recomputes it
 *
 * Q-161 (2026-11-22, diag-ux UX-1) changed what is SHOWN and ANNOUNCED, not
 * what is decided:
 *   - Alarm states carry their age as visible text ("Stale · 3m 05s",
 *     "Cached · 41m 00s"). Design invariant I2 says "STALE with age"; the age
 *     used to exist only in aria-label/title, where a sighted user never sees it.
 *   - Compact mode keeps a visible word. It used to be an 8 px coloured dot
 *     and nothing else — colour as the sole carrier of the state (WCAG 1.4.1).
 *     Compact alarms carry a short age too ("Stale 3m", "Cached 41m"): the
 *     only two badges fed a VENDOR stamp (/desk, /sector) are compact, so a
 *     word-only compact stale would have left I2's "STALE with age" on no
 *     live-quote surface at all (red-team BLOCK, 2026-11-29).
 *   - The 1-second tick no longer sits in a live region. The root used to be
 *     `role="status"` with the ticking age as its text and its aria-label, so a
 *     screen reader heard "~11s ago, ~12s ago, …". The only live node now is a
 *     visually hidden one whose text changes on a transition INTO a degraded
 *     state (`DEGRADED_KINDS`) and is cleared on recovery. It is empty at
 *     mount: a badge that renders already degraded is page content, not news.
 *   - `mode="artifact"` — see `lib/data/freshness.ts` (TWO MODES).
 *
 * Usage:
 *   <DataFreshnessIndicator quoteTime={data?.quoteTime} calendar="us-equity" />
 *   <DataFreshnessIndicator delayedMinutes={15} label="Options" />
 *   <DataFreshnessIndicator mode="artifact" ttlSec={3600} quoteTime={computedAtMs} />
 */

import { useEffect, useState } from 'react'
import {
  classifyFreshness,
  DEGRADED_KINDS,
  formatAge,
  formatAgeShort,
  type FreshnessKind,
  type TradingCalendar,
} from '@/lib/data/freshness'
import { formatNySessionStamp } from '@/lib/api/marketHours'

interface BaseProps {
  /** Unix milliseconds of latest data point. null/undefined = unknown */
  quoteTime?: number | null
  /** Compact: one word, no label prefix; alarm states keep a short age ("Stale 3m"). */
  compact?: boolean
  /** Override label prefix */
  label?: string
  /**
   * The value was served from a cache rather than fetched live (I2).
   *
   * This exists because `_cached: true` was set by three API routes and read by
   * NOBODY — the substitution happened and the flag died in the JSON, which is
   * exactly what I2 names and forbids ("never substitute a cached value for a
   * live one without a visible flag"). The Q-079 audit rated I2 VIOLATED on this
   * clause alone.
   */
  cached?: boolean
  /**
   * The vendor contractually delays this feed by N minutes (I1 provenance).
   *
   * `app/api/options/[ticker]/route.ts` has emitted
   * `dataProvenance {delayedMinutes: 15, realtime: false}` since Phase 13, with
   * a comment saying the UI should "render an explicit DELAYED label". Measured
   * 2026-09-13: one occurrence repo-wide — the producer. No component read it
   * and no user was ever told. Same dead-flag shape as `cached`, one layer up.
   */
  delayedMinutes?: number | null
  /**
   * Trading calendar the age is judged against. Defaults to `'always-open'`
   * (naive wall-clock). Pass `'us-equity'` for a US equities vendor quote, or
   * the badge will alarm for every hour the market is shut. Ignored in
   * artifact mode.
   */
  calendar?: TradingCalendar
  /** The vendor's word on the session, where the quote carries it. */
  marketOpen?: boolean | null
}

/**
 * `mode` defaults to `'quote'`, so every existing caller is unchanged.
 * `'artifact'` REQUIRES `ttlSec` at the type level: an artifact with no refresh
 * window cannot be judged, and the classifier fails closed (stale) if a bad
 * value reaches it at runtime anyway.
 */
type ModeProps =
  | { mode?: 'quote'; ttlSec?: never }
  | { mode: 'artifact'; ttlSec: number }

type Props = BaseProps & ModeProps

interface Presentation {
  dotClass: string
  textClass: string
  /** Visible text in full mode (label prefix added by the caller). */
  text: string
  /** Visible text in compact mode: one word (plus a short age on alarms), never empty. */
  word: string
  /** Full description for assistive technology and the tooltip. */
  description: string
  /** What the live region says when the badge DEGRADES into this state. */
  announcement: string
}

export function DataFreshnessIndicator({
  quoteTime,
  compact = false,
  label,
  cached = false,
  delayedMinutes = null,
  calendar = 'always-open',
  mode = 'quote',
  ttlSec,
  marketOpen,
}: Props) {
  // Tick once per second to keep age fresh. The tick reaches visible text and
  // the non-live description only — never the live region (see header).
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const state = classifyFreshness({ quoteTime, now, cached, delayedMinutes, calendar, mode, ttlSec, marketOpen })
  const { kind, ageSec } = state
  const withLabel = (text: string) => (label ? `${label}: ${text}` : text)
  const p = present(kind, ageSec, state.delayedMinutes, quoteTime, mode, ttlSec)

  // Announce transitions INTO a degraded state; clear on recovery. The
  // "adjust state while rendering" pattern (react.dev, "You might not need an
  // effect") rather than an effect, so the announcement lands in the same
  // commit as the visible change.
  const [prevKind, setPrevKind] = useState<FreshnessKind>(kind)
  const [announcement, setAnnouncement] = useState('')
  if (kind !== prevKind) {
    setPrevKind(kind)
    setAnnouncement(DEGRADED_KINDS.has(kind) ? withLabel(p.announcement) : '')
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 text-[10.5px] font-medium tabular-nums"
      title={withLabel(p.description)}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${p.dotClass}`} aria-hidden="true" />
      {/* Visible text is hidden from AT because the description below says the
          same thing in full; reading both would say it twice. */}
      <span className={p.textClass} aria-hidden="true">
        {compact ? p.word : withLabel(p.text)}
      </span>
      <span className="sr-only">{withLabel(p.description)}</span>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </span>
  )
}

function present(
  kind: FreshnessKind,
  ageSec: number | null,
  delayedMinutes: number | null,
  quoteTime: number | null | undefined,
  mode: 'quote' | 'artifact',
  ttlSec: number | undefined,
): Presentation {
  switch (kind) {
    case 'cached': {
      // CACHED OUTRANKS EVERY FRESHNESS STATE, INCLUDING "Live" — a stored copy
      // with a recent timestamp would otherwise render green and pulsing.
      return {
        dotClass: 'bg-amber-400/80 ring-1 ring-amber-300/40',
        textClass: 'text-amber-300',
        text: ageSec == null ? 'Cached' : `Cached · ${formatAge(ageSec)}`,
        word: ageSec == null ? 'Cached' : `Cached ${formatAgeShort(ageSec)}`,
        description: ageSec == null
          ? 'Value served from cache, not fetched live; timestamp unknown'
          : mode === 'artifact'
          ? `Result served from cache, computed ${ageSec} seconds ago; the data in it can be older`
          : `Value served from cache, not fetched live; underlying data is ${ageSec} seconds old`,
        announcement: 'now served from cache, not fetched live',
      }
    }
    case 'delayed': {
      const mins = delayedMinutes ?? 0
      return {
        dotClass: 'bg-sky-400/90 ring-1 ring-sky-300/40',
        textClass: 'text-sky-300',
        text: `Delayed ${mins}m`,
        word: 'Delayed',
        description: `Vendor feed is delayed by approximately ${mins} minutes; these are not real-time prices`,
        announcement: `feed delayed by approximately ${mins} minutes`,
      }
    }
    case 'atClose': {
      // The market is shut and this is the latest session's data. There is no
      // fresher value in existence, so an alarm here names an action that
      // cannot help — and an alarm that is on 80% of the week is read by nobody
      // when it finally means something.
      const stamp = quoteTime != null ? formatNySessionStamp(new Date(quoteTime)) : ''
      return {
        dotClass: 'bg-slate-400/80',
        textClass: 'text-slate-300',
        text: stamp ? `At close · ${stamp}` : 'At close',
        word: 'At close',
        description: `Market closed. Data is as of the last session close${stamp ? `, ${stamp}` : ''}.`,
        announcement: '',
      }
    }
    case 'live': {
      return {
        dotClass: 'bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.6)]',
        textClass: 'text-emerald-300',
        text: 'Live',
        word: 'Live',
        description: `Data is live, ${ageSec} seconds old`,
        announcement: '',
      }
    }
    case 'recent': {
      const age = formatAge(ageSec as number)
      return {
        dotClass: 'bg-amber-400',
        textClass: 'text-amber-300',
        text: `~${age} ago`,
        word: `~${age}`,
        description: `Data is ${ageSec} seconds old`,
        announcement: '',
      }
    }
    case 'computed': {
      // Artifact mode only. Deliberately not green and not "Live": the stamp is
      // our compute clock, not a vendor's.
      return {
        dotClass: 'bg-slate-400/80',
        textClass: 'text-slate-300',
        text: `Computed ${formatAge(ageSec as number)} ago`,
        word: 'Computed',
        description: `Computed result, ${ageSec} seconds old; within its ${ttlSec}-second refresh window`,
        announcement: '',
      }
    }
    case 'stale': {
      const age = formatAge(ageSec as number)
      return {
        dotClass: 'bg-red-500',
        textClass: 'text-red-300',
        text: `Stale · ${age}`,
        word: `Stale ${formatAgeShort(ageSec as number)}`,
        description: mode === 'artifact'
          ? `Computed result is past its refresh window, ${ageSec} seconds old; consider refreshing`
          : `Data is stale, ${ageSec} seconds old; consider refreshing`,
        announcement: mode === 'artifact'
          ? 'computed result is past its refresh window; consider refreshing'
          : 'data is stale; consider refreshing',
      }
    }
    default: {
      return {
        dotClass: 'bg-slate-500/60',
        textClass: 'text-slate-400',
        text: '—',
        word: '—',
        description: 'Data timestamp unknown',
        announcement: 'data timestamp unknown',
      }
    }
  }
}

export default DataFreshnessIndicator
