'use client'

/**
 * LiveSignalsPanel — live signal table + sector breadth + market regime
 * for the backtest page Signals tab.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx. Has its
 * own fetch lifecycle (loading + AbortController), sort/filter state, and
 * derived market-regime summary.
 *
 * Pre-extract: the function lived at app/backtest/page.tsx:607. The diff
 * is a pure move — body identical, only imports differ.
 */

import { formatLocalTime, formatPrice, UI_LOCALE, formatSignedPoints, formatSignedPercent } from '@/lib/format'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'
import { MetricTooltip } from '@/components/MetricTooltip'
import { SortableTh, type SortDirection } from '@/components/ui/SortableTh'
import { apiUrl } from '@/lib/apiBase'
import { LIVE_SIGNALS_RESPONSE_TTL_SEC } from '@/lib/backtest/responseTtl'
import { DEFAULT_CONFIG } from '@/lib/backtest/signalTypes'

type SortKey = 'ticker' | 'sector' | 'price' | 'changePct' | 'zone' | 'action' | 'confidence' | 'rsi14' | 'atrPct' | 'deviationPct' | 'slopePct'

const STRING_KEYS = new Set<SortKey>(['ticker', 'sector', 'zone', 'action'])

const SORT_COLUMNS: ReadonlyArray<readonly [SortKey, string]> = [
  ['ticker', 'Ticker'], ['sector', 'Sector'], ['price', 'Price'], ['changePct', 'Chg%'], ['zone', 'Regime'],
  ['action', 'Signal'], ['confidence', 'Conf%'], ['rsi14', 'RSI'], ['atrPct', 'ATR%'], ['deviationPct', '200SMA Dev'],
  ['slopePct', 'Slope'],
]

/**
 * Q-168 (QV-4): one class for every confidence value. On the production path
 * confidence is a fixed label per zone (BUY 75–90, SELL 82–95, HOLD 20–55;
 * lib/metricGlossary.ts `confidence`), so the old emerald-at-≥70 encoded the
 * ACTION, not a measured strength — every BUY and SELL was green — and the
 * realised win rate by value is mixed (75 sat below the base rate, 90 above,
 * neither significant). Green said "act" where the glossary says "not a
 * probability".
 */
const CONFIDENCE_CLASS = 'bg-slate-700/50 text-slate-300'

/**
 * Q-105: the Size cell. Only a BUY opens a position, so only a BUY has a size.
 * The signal's `KellyFraction` is a placeholder on HOLD (0.10) and 1.0 on SELL,
 * and rendering those under a "Kelly" header told users SELL meant "100%" on a
 * page whose rules say SELL closes nothing and sizing is not a Kelly calculation.
 */
export function positionSizeLabel(action: unknown, fraction: number | null, price?: number | null): string {
  if (action !== 'BUY' || fraction == null || !Number.isFinite(fraction)) return '—'
  // Round 2 (R2-3): the engine rounds DOWN to whole shares and skips a BUY that
  // cannot buy one, so on the starting capital a BUY priced above the first
  // allocation is not a position at all. Showing "15%" there repeated the
  // "fixed 15% per BUY" error on a second surface.
  if (price != null && Number.isFinite(price) && price > DEFAULT_CONFIG.initialCapital * fraction) return 'skipped'
  return `${Math.round(fraction * 100)}%`
}

export function LiveSignalsPanel() {
  const [signals, setSignals] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [lastFetched, setLastFetched] = useState<string | null>(null)
  // Q-168 (QV-4): the default sort was confidence, descending — which, with
  // confidence a fixed label per action, put every SELL 95 at the top. Ticker
  // order ranks nothing.
  const [sortKey, setSortKey] = useState<SortKey>('ticker')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [filterSector, setFilterSector] = useState<string>('All')
  const [filterAction, setFilterAction] = useState<string>('All')
  const [refreshing, setRefreshing] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const inFlight = useRef<AbortController | null>(null)

  // Phase 14 wave 9: signal-aware fetch with diagnostic logging on failure.
  // Q-168: a failed fetch says so (it returned silently), and a refresh keeps
  // the signals it failed to replace — their badge keeps counting their age.
  const fetchLive = useCallback(async (signal: AbortSignal) => {
    try {
      const res = await fetch(apiUrl('/api/backtest/live'), { cache: 'no-store', signal })
      if (!res.ok) {
        if (!signal.aborted) setFetchError(`HTTP ${res.status}`)
        return
      }
      const json = await res.json()
      if (signal.aborted) return
      setSignals(json)
      setFetchError(null)
      setLastFetched(formatLocalTime(new Date()))
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      console.warn('[backtest/LiveSignalsPanel] fetch failed', err)
      setFetchError(err instanceof Error ? err.message : 'request failed')
    } finally {
      if (!signal.aborted) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  const load = useCallback(() => {
    inFlight.current?.abort()
    const controller = new AbortController()
    inFlight.current = controller
    void fetchLive(controller.signal)
    return controller
  }, [fetchLive])

  useEffect(() => {
    const controller = load()
    return () => controller.abort()
  }, [load])

  // Q-168: past its 60 s window the artifact badge says "consider
  // refreshing"; this panel fetches once on mount, so without this button
  // the only way to act on that was reloading the page.
  const refresh = () => {
    setRefreshing(true)
    load()
  }

  // Q-168 (Q161-R3, Q161-R2): an ARTIFACT badge — `_cachedAt` is our compute
  // clock, so quote mode read green "Live" for ~10 s after each compute. It
  // is mounted from the first render, through loading, so a response that
  // arrives (or a refresh that comes back) CACHED is an announced transition.
  const cachedAt = typeof signals?._cachedAt === 'number' ? signals._cachedAt : null
  const receipt = (
    <div className="flex flex-wrap items-center gap-3">
      <DataFreshnessIndicator
        mode="artifact"
        ttlSec={LIVE_SIGNALS_RESPONSE_TTL_SEC}
        quoteTime={cachedAt}
        cached={signals?._cached === true}
        label="Signals"
      />
      {lastFetched && (
        <span className="text-[10.5px] text-slate-400 font-mono">fetched {lastFetched}</span>
      )}
      <button
        type="button"
        onClick={refresh}
        disabled={refreshing || loading}
        className="px-2.5 py-1 min-h-6 bg-slate-800 text-slate-300 text-[11px] rounded border border-slate-700 hover:bg-slate-700 disabled:opacity-50"
      >
        {refreshing ? 'Refreshing…' : 'Refresh signals'}
      </button>
      {fetchError && (
        <span role="status" className="text-[11px] text-amber-300">
          {signals ? `Refresh failed (${fetchError}); the signals below are from the earlier fetch.` : `Fetch failed (${fetchError}).`}
        </span>
      )}
    </div>
  )

  if (loading) return (
    <div className="space-y-4">
      {receipt}
      <div className="flex items-center gap-3 text-slate-400 text-sm py-8 justify-center">
        <div className="w-5 h-5 border-2 border-slate-500 border-t-cyan-400 rounded-full motion-safe:animate-spin" />
        Loading live signals…
      </div>
    </div>
  )
  if (!signals) return (
    <div className="space-y-4">
      {receipt}
      <div className="text-slate-400 text-sm py-8 text-center">No live signal data available.</div>
    </div>
  )

  const rawInsts = (signals.instruments as Array<Record<string, unknown>>) ?? []
  // Defensive: API can return a payload without `summary` (initial deploy,
  // partial cache miss, schema drift). The cast hides the absence — the
  // `?? {}` fallback keeps the buyCount/holdCount/sellCount destructure
  // safe (each picks a `?? 0` default below). Without this, the panel
  // crashed to the nearest error boundary.
  const summary = (signals.summary as Record<string, number> | undefined) ?? {}

  // ── Sector + data freshness ──────────────────────────────────────────────
  const sectors = ['All', ...Array.from(new Set(rawInsts.map(i => i.sector as string))).sort()]
  const allDates = rawInsts.map(i => i.lastDate as string | null).filter(Boolean) as string[]
  // Q-302: the date most instruments end on (the newer one on a tie), not the newest of all.
  const onDate = new Map<string, number>()
  for (const d of allDates) onDate.set(d, (onDate.get(d) ?? 0) + 1)
  const [dataDate, dataCount] = [...onDate].sort(([a, m], [b, n]) => n - m || b.localeCompare(a, UI_LOCALE))[0] ?? []

  // ── Market regime AI summary ──────────────────────────────────────────────
  const buyCount = summary.buySignals ?? 0
  const holdCount = summary.holdSignals ?? 0
  const sellCount = summary.sellSignals ?? 0
  const total = buyCount + holdCount + sellCount
  const buyPct = total > 0 ? (buyCount / total * 100).toFixed(0) : '0'

  // Sector breadth: how many sectors have BUY signals
  const sectorWithBuy = new Set(rawInsts.filter(i => i.action === 'BUY').map(i => i.sector as string)).size
  const totalSectors = new Set(rawInsts.map(i => i.sector as string)).size

  let marketRegimeLabel = 'NEUTRAL'
  let regimeEmoji = '⚖️'
  let regimeColor = 'text-slate-400'
  let regimeDesc = ''

  // Q-168 (UX-10): the descriptions told the reader what to do ("selective
  // buying in corrections", "Awaiting setups", "Risk-off environment") from a
  // count of the classifier's own labels. They now state the count.
  if (buyPct !== '0' && Number(buyPct) > 40) {
    marketRegimeLabel = 'BULL REGIME'
    regimeEmoji = '🟢'
    regimeColor = 'text-emerald-400'
    regimeDesc = `${buyCount} of ${total} instruments carry a BUY label, in ${sectorWithBuy} of ${totalSectors} sectors.`
  } else if (sellCount > buyCount * 2) {
    marketRegimeLabel = 'BEAR REGIME'
    regimeEmoji = '🔴'
    regimeColor = 'text-red-400'
    regimeDesc = `${sellCount} of ${total} instruments carry a SELL label, more than twice the ${buyCount} with a BUY label.`
  } else if (holdCount > total * 0.7) {
    marketRegimeLabel = 'PAUSE / DISTRIBUTION'
    regimeEmoji = '⚠️'
    regimeColor = 'text-amber-400'
    regimeDesc = `${holdCount} of ${total} instruments carry a HOLD label.`
  } else {
    regimeDesc = `${buyCount} BUY / ${holdCount} HOLD / ${sellCount} SELL across ${total} instruments.`
  }

  // RSI market breadth: % of instruments with RSI < 30 (oversold) vs RSI > 70 (overbought)
  const oversoldCount = rawInsts.filter(i => (i.rsi14 as number) != null && (i.rsi14 as number) < 30).length
  const overboughtCount = rawInsts.filter(i => (i.rsi14 as number) != null && (i.rsi14 as number) > 70).length
  const rsiBreadth = oversoldCount + overboughtCount > 0
    ? `${oversoldCount} oversold / ${overboughtCount} overbought`
    : 'RSI breadth neutral'

  // ── Filtering ──────────────────────────────────────────────────────────────
  let insts = [...rawInsts]
  if (filterSector !== 'All') insts = insts.filter(i => i.sector === filterSector)
  if (filterAction !== 'All') insts = insts.filter(i => i.action === filterAction)

  // ── Sorting ────────────────────────────────────────────────────────────────
  // The comparator must produce deterministic ordering even when the API
  // emits unexpected runtime types in a "numeric" column (NaN, string in a
  // number slot). Array.prototype.sort with a non-deterministic comparator
  // re-orders rows across renders.
  //
  // String columns: cast then `localeCompare`. Unknown / non-string falls
  // back to ''.
  // Number columns: `typeof === 'number' && isFinite(v)` narrowing. NaN /
  // non-number falls to the null branch (sorted to the end regardless of
  // direction).
  insts.sort((a, b) => {
    const av = a[sortKey]
    const bv = b[sortKey]
    if (STRING_KEYS.has(sortKey)) {
      const as = typeof av === 'string' ? av : ''
      const bs = typeof bv === 'string' ? bv : ''
      if (as === '' && bs === '') return 0
      if (as === '') return 1
      if (bs === '') return -1
      const cmp = as.localeCompare(bs, UI_LOCALE)
      return sortDir === 'asc' ? cmp : -cmp
    }
    const an = typeof av === 'number' && Number.isFinite(av) ? av : null
    const bn = typeof bv === 'number' && Number.isFinite(bv) ? bv : null
    if (an == null && bn == null) return 0
    if (an == null) return 1
    if (bn == null) return -1
    const cmp = an < bn ? -1 : an > bn ? 1 : 0
    return sortDir === 'asc' ? cmp : -cmp
  })

  const zoneColorMap: Record<string, string> = {
    EXTREME_BULL: '#ef4444', EXTENDED_BULL: '#f97316', HEALTHY_BULL: '#22c55e',
    FIRST_DIP: '#84cc16', DEEP_DIP: '#eab308', BEAR_ALERT: '#f97316',
    CRASH_ZONE: '#ef4444', INSUFFICIENT_DATA: '#94a3b8',
  }

  const ariaSort = (key: SortKey): SortDirection =>
    sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'

  return (
    <div className="space-y-4">
      {receipt}
      {/* ── Market Intelligence Summary ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Market regime badge */}
        <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-4">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-2xl">{regimeEmoji}</span>
            <span className={`text-lg font-bold ${regimeColor}`}>{marketRegimeLabel}</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">{regimeDesc}</p>
          <p className="text-[10px] text-slate-400 mt-1">A count of the model&apos;s current labels, not a forecast.</p>
        </div>
        {/* Breadth indicators */}
        <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-4">
          <div className="text-xs text-slate-400 uppercase tracking-widest mb-2">Signal Breadth</div>
          <div className="flex items-center gap-4 mb-1">
            <div className="flex gap-2">
              <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-bold">{buyCount} BUY</span>
              <span className="text-xs px-2 py-0.5 rounded bg-slate-700/50 border border-slate-600 text-slate-400 font-bold">{holdCount} HOLD</span>
              <span className="text-xs px-2 py-0.5 rounded bg-red-500/10 border border-red-500/30 text-red-400 font-bold">{sellCount} SELL</span>
            </div>
          </div>
          <div className="text-[10px] text-slate-400">{rsiBreadth}</div>
          <div className="mt-1 h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
            <div className="h-full bg-emerald-500" style={{ width: `${buyPct}%` }} />
            <div className="h-full bg-slate-600" style={{ width: `${(holdCount / Math.max(total, 1)) * 100}%` }} />
            <div className="h-full bg-red-500" style={{ width: `${(sellCount / Math.max(total, 1)) * 100}%` }} />
          </div>
        </div>
        {/* Data freshness + filters */}
        <div className="bg-slate-900/60 rounded-2xl border border-slate-800 p-4">
          <div className="text-xs text-slate-400 uppercase tracking-widest mb-2">Filters</div>
          <div className="flex flex-wrap gap-2 mb-1">
            <select value={filterSector} aria-label="Filter by sector" onChange={e => setFilterSector(e.target.value)}
              className="bg-slate-800 text-slate-300 text-[11px] rounded px-2 py-1 border border-slate-700">
              {sectors.map(s => <option key={s} value={s}>{s === 'All' ? `All Sectors (${total})` : s}</option>)}
            </select>
            <select value={filterAction} aria-label="Filter by label" onChange={e => setFilterAction(e.target.value)}
              className="bg-slate-800 text-slate-300 text-[11px] rounded px-2 py-1 border border-slate-700">
              {[['All','All Actions'],['BUY','BUY only'],['HOLD','HOLD only'],['SELL','SELL only']].map(([v,l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>
          {/* AL-2/DQ-7 (2026-08-15): this line used to read "Live data refreshes
              every 60s". Nothing here refreshes every 60 seconds. The inputs are
              committed weekly fixtures (scripts/backtestData/*.json, refreshed by
              the Sunday 22:00 UTC data cron), the 60s was CACHE_TTL_MS in
              app/api/backtest/live/route.ts — a server-side memo window for
              recomputing the SAME frozen inputs — and this panel fetches exactly
              once on mount (no polling), so nothing repeats client-side either.
              Stating the fixture's as-of date and its real cadence is the only
              claim here that survives contact with the data. */}
          {/*
            I2 (Q110-P2, 2026-09-05) — /api/backtest/live holds a 60-second
            module-level cache and served the stored payload with nothing marking
            it, so a minute-old signal set rendered identically to a fresh one.
            `lastFetched` was ALSO set here and rendered by nobody, which is the
            same dead-flag shape one level up. Q-168: both moved to `receipt`
            above, which stays mounted while the panel loads.
          */}
          {dataDate && (
            <div className="text-[10px] text-slate-400">
              Data through <span className="text-slate-400 font-mono">{dataDate}</span>{dataCount < rawInsts.length && ` (${dataCount} of ${rawInsts.length} instruments)`} · fixture refreshed weekly (Sun 22:00 UTC)
            </div>
          )}
        </div>
      </div>

      {/* ── Sector regime matrix ── */}
      <div className="bg-slate-900/40 rounded-xl border border-slate-800 p-4">
        <div className="text-xs text-slate-400 uppercase tracking-widest mb-3">Sector Regime Map</div>
        <div className="flex flex-wrap gap-2">
          {sectors.filter(s => s !== 'All').map(sector => {
            const sInsts = rawInsts.filter(i => i.sector === sector)
            const sBuy = sInsts.filter(i => i.action === 'BUY').length
            const sSell = sInsts.filter(i => i.action === 'SELL').length
            const dominant = sBuy > sSell ? 'BUY' : sSell > sBuy ? 'SELL' : 'HOLD'
            const col = dominant === 'BUY' ? '#22c55e' : dominant === 'SELL' ? '#ef4444' : '#94a3b8'
            return (
              <div key={sector} className="flex flex-col items-center px-3 py-2 rounded-lg border border-slate-800" style={{ backgroundColor: col + '15' }}>
                <span className="text-[10px] text-slate-400 mb-1">{sector}</span>
                <span className="text-sm font-bold font-mono" style={{ color: col }}>{sBuy}↑ {sSell}↓</span>
                <span className="text-[9px] text-slate-400 mt-0.5">{sInsts.length} instr.</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* ── Signals table ── */}
      <div className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-xs">
          <thead className="bg-slate-900 border-b border-slate-800">
            <tr>
              {/* Q-168 (UX-9): these were <th onClick> — not focusable, so not
                  operable without a mouse. SortableTh puts a real button in
                  the header and aria-sort on the <th>. */}
              {SORT_COLUMNS.map(([k, h]) => (
                <SortableTh
                  key={k}
                  label={h}
                  sort={ariaSort(k)}
                  firstDirection={STRING_KEYS.has(k) ? 'ascending' : 'descending'}
                  onSortChange={(next) => {
                    setSortKey(k)
                    setSortDir(next === 'ascending' ? 'asc' : 'desc')
                  }}
                >
                  {k === 'confidence' && <MetricTooltip metricKey="confidence" compact />}
                </SortableTh>
              ))}
              {/* Q-105: this column was headed "Kelly" and showed SELL at 100% and
                  every HOLD at 10% — the signal's KellyFraction field, which on
                  the production path is a fixed 15% for BUY and a placeholder
                  otherwise. The engine sizes only BUYs and SELL closes nothing,
                  so only a BUY has a size to show. */}
              <th scope="col" className="px-3 py-2 text-left text-slate-400 uppercase tracking-wider font-medium">Size</th>
              <th scope="col" className="px-3 py-2 text-left text-slate-400 uppercase tracking-wider font-medium">Last Data</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/50">
            {insts.slice(0, 200).map((inst: Record<string, unknown>, i: number) => {
              // Hoist + narrow once per row. Cast-then-deref scattered through
              // the JSX hid these null cases; each `as number` was a runtime
              // no-op that silently let `null * 100 = 0` and `undefined * 100
              // = NaN` flow into `.toFixed()` (producing 'NaN%' or 'undefined'
              // text). Hoisting also lets className predicates check the same
              // narrowed value the text content uses — fixes the prior
              // `null >= 0 → true → text-emerald-400` bug that painted '—'
              // cells green.
              const action = inst.action as string | undefined
              const ticker = inst.ticker as string | undefined
              const sector = inst.sector as string | undefined
              const zone = inst.zone as string | undefined
              const lastDate = inst.lastDate as string | undefined
              const price = typeof inst.price === 'number' ? inst.price : null
              const changePct = typeof inst.changePct === 'number' ? inst.changePct : null
              const confidence = typeof inst.confidence === 'number' ? inst.confidence : null
              const rsi14 = typeof inst.rsi14 === 'number' ? inst.rsi14 : null
              const atrPct = typeof inst.atrPct === 'number' ? inst.atrPct : null
              const deviationPct = typeof inst.deviationPct === 'number' ? inst.deviationPct : null
              const slopePct = typeof inst.slopePct === 'number' ? inst.slopePct : null
              const kellyFraction = typeof inst.KellyFraction === 'number' ? inst.KellyFraction : null

              const actionColor = action === 'BUY' ? 'text-emerald-400' : action === 'SELL' ? 'text-red-400' : 'text-slate-400'
              const zoneColor = zone != null ? (zoneColorMap[zone] ?? '#94a3b8') : '#94a3b8'
              const zoneLabel = zone != null ? zone.replace(/_/g, ' ') : '—'

              const changePctColor = changePct == null ? 'text-slate-400' : changePct >= 0 ? 'text-emerald-400' : 'text-red-400'
              const confidenceColor = confidence == null ? 'bg-slate-700/50 text-slate-400' : CONFIDENCE_CLASS
              const deviationColor = deviationPct == null
                ? 'text-slate-400'
                : deviationPct < -20
                  ? 'text-red-400'
                  : deviationPct < 0
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              const slopeColor = slopePct == null ? 'text-slate-400' : slopePct > 0 ? 'text-emerald-400' : 'text-slate-400'

              return (
                <tr key={i} className={`hover:bg-slate-800/30 transition-colors ${action === 'BUY' ? 'border-l-2 border-l-emerald-500/50' : action === 'SELL' ? 'border-l-2 border-l-red-500/50' : ''}`}>
                  <td className="px-3 py-2 font-mono font-bold text-white">{ticker ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-400 text-[10px]">{sector ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-white">
                    {formatPrice(price, 'USD')}
                  </td>
                  <td className={`px-3 py-2 font-mono font-medium ${changePctColor}`}>
                    {formatSignedPoints(changePct)}
                  </td>
                  <td className="px-3 py-2">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium" style={{ color: zoneColor, backgroundColor: zoneColor + '20' }}>
                      {zoneLabel}
                    </span>
                  </td>
                  <td className={`px-3 py-2 font-bold text-sm ${actionColor}`}>{action ?? '—'}</td>
                  <td className="px-3 py-2 font-mono">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] ${confidenceColor}`}>
                      {confidence != null ? confidence.toFixed(0) : '—'}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-300">
                    {rsi14 != null
                      ? <span className="text-slate-300" data-testid="rsi-value">
                          {rsi14.toFixed(1)}
                        </span>
                      : '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-300">
                    {atrPct != null ? `${atrPct.toFixed(2)}%` : '—'}
                  </td>
                  <td className={`px-3 py-2 font-mono font-medium ${deviationColor}`}>
                    {formatSignedPoints(deviationPct, 1)}
                  </td>
                  <td className={`px-3 py-2 font-mono ${slopeColor}`}>
                    {formatSignedPercent(slopePct, 4)}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400">
                    {positionSizeLabel(action, kellyFraction, price)}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400 text-[10px]">{lastDate ?? '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {insts.length === 0 && (
          <div className="py-8 text-center text-slate-400 text-xs">No instruments match current filters.</div>
        )}
        {insts.length > 200 && (
          <div className="py-2 text-center text-[10px] text-slate-400 border-t border-slate-800">
            Showing 200 of {insts.length} instruments · Sort or filter to see more
          </div>
        )}
      </div>

      {/* Q-063-NEW: factual caveat — this panel is current model state, not P&L. */}
      <p className="text-[10px] leading-relaxed text-slate-400">
        Live signals reflect the current model state, not realized trade P&amp;L.
        Backtested win rate and cost assumptions are shown in the metrics summary above.
      </p>
    </div>
  )
}
