'use client'

import { LocalTime } from '@/components/LocalTime'
import { useState, useEffect, useCallback, useId, useRef } from 'react'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'
import { Tabs } from '@/components/ui/Tabs'
import { apiUrl } from '@/lib/apiBase'
import InstrumentTable from '@/components/backtest/InstrumentTable'
import { PortfolioTradeLog } from '@/components/backtest/PortfolioTradeLog'
import type {
  BacktestResult,
  EngineBaseRateCounts,
  ExcludedMember,
  PortfolioExposure,
  PortfolioWindow,
  PortfolioWinRateInterval,
  StalenessAssessment,
} from '@/lib/backtest/engine'
import { BACKTEST_RESPONSE_TTL_SEC } from '@/lib/backtest/responseTtl'
import { unmatchedSelection } from '@/lib/backtest/tickerSelection'
import { SECTOR_COLORS_BY_NAME } from '@/lib/sectorColors'
// Q-054-NEW (Phase 16 S2): god-component decomposition. Previously
// AnalysisTab / PeriodSplitPanel / LiveSignalsPanel / MetricCard +
// the key-metrics strip + overview-tab content lived inline (887 LOC).
// Each is now its own module under components/backtest/; this page is
// the orchestration shell.
import { AnalysisTab } from '@/components/backtest/AnalysisTab'
import { LiveSignalsPanel } from '@/components/backtest/LiveSignalsPanel'
import { OverviewTab } from '@/components/backtest/OverviewTab'
import { KeyMetricsStrip } from '@/components/backtest/KeyMetricsStrip'
import { ENGINE_SUMMARY, UNIVERSE_STOCK_COUNT, rulesForPath, rulesMismatchNote, type SignalPath } from '@/lib/backtest/strategyDescription'
import { BACKTEST_WARMUP_BARS } from '@/lib/backtest/strategyConstants'

interface BacktestData {
  runId: string
  computedAt: string
  instruments: { ticker: string; sector: string; candles: number }[]
  results: BacktestResult[]
  /** Q-134: optional — a cached response from before the field existed lacks it. */
  signalPath?: SignalPath
  portfolio: {
    // Q-167 F2: null (was 0) when the dated combine could not run; see
    // portfolioUnavailableReason.
    avgReturn: number | null
    avgAnnReturn: number | null
    bnhAvg: number | null
    alpha: number | null
    sharpeRatio: number | null
    sortinoRatio: number | null
    // Q-143: the comparator the corrected Sharpe ships with. Optional for
    // CDN-cached responses from before the fields existed. The per-instrument
    // pairs render in the Instruments and Analysis tabs; the PORTFOLIO pair is
    // not on the strip yet (left out of Q-168's scope; see its handoff).
    comparatorSharpe?: number | null
    comparatorSortino?: number | null
    sharpeDiff?: number | null
    sharpeDiffSE?: number | null
    sharpeDiffZ?: number | null
    avgGrossExposure?: number | null
    timingMatchedReturn?: number | null
    maxPortfolioDd: number | null
    /** Q-167 (QV-2): null when no trade closed (was 0). */
    winRate: number | null
    profitFactor: number
    avgTradeReturn: number
    totalTrades: number
    totalInstruments: number
    sectorSummary: Record<string, { totalReturn: number; annReturn: number; tickers: string[] }>
    // F-1/F-1a: instruments dropped from the summary for insufficient history.
    // Optional for backward-compat with cached responses from before the fix.
    excludedTickers?: string[]
    // Q-136: never opened a position (one unit > allocation); optional for
    // cached responses from before the field existed.
    untradeableTickers?: string[]
    // Q-167: outside the dated combine (stale data / no usable dates);
    // optional for cached responses from before the field existed.
    excludedMembers?: ExcludedMember[]
    // Q-167 F2: optional for cached responses from before the field existed.
    portfolioUnavailableReason?: string | null
    // Q-167 R9: rendered by KeyMetricsStrip; optional for older cached responses.
    portfolioWindow?: PortfolioWindow | null
    staleness?: StalenessAssessment
    // Q-167 (EX-2, QV-2), rendered by KeyMetricsStrip since Q-168. Optional
    // for cached responses from before the fields existed.
    exposure?: PortfolioExposure | null
    baseRateWinRate?: number | null
    baseRateSample?: EngineBaseRateCounts | null
    winRateInterval?: PortfolioWinRateInterval | null
  }
  /**
   * I2 (Q110-P2, 2026-09-05) — /api/backtest holds a ONE-HOUR module-level
   * cache and served the stored payload with nothing marking it, so an
   * hour-old full backtest rendered as though it had just been computed. At
   * that TTL a boolean is the wrong affordance: the honest signal is the age,
   * so `_cachedAt` is what the badge renders. `computedAt` below is the
   * BACKTEST's own timestamp and is not the same thing as when this response
   * was stored — the two diverge by exactly the cache age, which is the number
   * a user needs.
   */
  _cached?: boolean
  _cachedAt?: number
}

// ─── Main page ─────────────────────────────────────────────────────────────────

type TabId = 'overview' | 'instruments' | 'trades' | 'signals' | 'analysis'

/**
 * One fetch outcome, tagged with the selection it answers. Q-168 (I2): the
 * page used to keep the previous selection's figures on screen, under the new
 * selection's pills, until the new fetch resolved. Render compares this key
 * with the current selection and shows the skeleton when they differ.
 */
interface Loaded {
  key: string
  data: BacktestData | null
  error: string | null
}

const selectionKey = (tickers: readonly string[]) => tickers.join(',')

export default function BacktestPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [activeTab, setActiveTab] = useState<TabId>('overview')
  const [refreshing, setRefreshing] = useState(false)
  // Ticker selector state
  const [selectedTickers, setSelectedTickers] = useState<string[]>([])
  const [tickerQuery, setTickerQuery] = useState('')
  const filterInputId = useId()
  // The in-flight request, so a refresh or a new selection aborts the one it
  // supersedes and a late response can never overwrite a newer one.
  const inFlight = useRef<AbortController | null>(null)

  // Phase 14 wave 9: an AbortSignal so rapid selectedTickers changes don't
  // race. Prior code could resolve out-of-order — the older fetch sometimes
  // won the race and overwrote state with stale data.
  const fetchData = useCallback(async (tickers: readonly string[], signal: AbortSignal) => {
    const key = selectionKey(tickers)
    try {
      const url = tickers.length > 0
        ? apiUrl(`/api/backtest?tickers=${tickers.map(encodeURIComponent).join(',')}`)
        : apiUrl('/api/backtest')
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json: BacktestData = await res.json()
      // Re-check signal before committing state — if the request was
      // superseded while the response was in flight, do NOT update.
      if (signal.aborted) return
      setLoaded({ key, data: json, error: null })
    } catch (e) {
      // AbortError is expected on rapid re-fetch — swallow silently.
      if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
      const message = e instanceof Error ? e.message : 'Failed to load backtest data'
      // A failed REFRESH keeps the figures it failed to replace; their badge
      // keeps counting their age, and the error says the refresh failed.
      setLoaded((prev) => ({ key, data: prev?.key === key ? prev.data : null, error: message }))
    } finally {
      if (!signal.aborted) setRefreshing(false)
    }
  }, [])

  const load = useCallback((tickers: readonly string[]) => {
    inFlight.current?.abort()
    const controller = new AbortController()
    inFlight.current = controller
    void fetchData(tickers, controller.signal)
    return controller
  }, [fetchData])

  useEffect(() => {
    const controller = load(selectedTickers)
    return () => controller.abort()
  }, [load, selectedTickers])

  const refresh = () => {
    setRefreshing(true)
    load(selectedTickers)
  }

  // The route splits `tickers` on commas before it normalises each token, so
  // "AAPL,MSFT" typed as one entry is two tickers there — and must be two
  // pills here, or unmatchedSelection flags "AAPL,MSFT" beside their results.
  const addTicker = () => {
    const tokens = tickerQuery.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean)
    if (tokens.length === 0) return
    setSelectedTickers((prev) => [...prev, ...tokens.filter((t, i) => !prev.includes(t) && tokens.indexOf(t) === i)])
    setTickerQuery('')
  }

  // Only the outcome for THIS selection is shown (see `Loaded`).
  const current = loaded?.key === selectionKey(selectedTickers) ? loaded : null
  const data = current?.data ?? null
  const error = current?.error ?? null

  const results = data?.results ?? []
  const portfolio = data?.portfolio ?? null
  const unmatched = data ? unmatchedSelection(selectedTickers, data.instruments) : []
  // Q-139: the traded window, from the data rather than a "5Y" label — the
  // history start is pinned (Q-102), so its length grows every week.
  const stockCandles = (data?.instruments ?? []).filter(i => i.ticker !== 'BTC' && i.candles > BACKTEST_WARMUP_BARS).map(i => i.candles).sort((a, b) => a - b)
  const tradedYears = stockCandles.length > 0
    ? (stockCandles[Math.floor(stockCandles.length / 2)] - BACKTEST_WARMUP_BARS) / 252
    : null
  const INITIAL_CAPITAL = 100_000
  // Q-302: with a filter, the universe note names what was computed.
  const filterClause = results.length > 0
    ? `results are computed over ${results.map(r => r.ticker).join(', ')} only, picked by your filter from`
    : data ? 'nothing is computed for this filter, which picks from' : 'your filter picks from'

  // Phase 14 (R5-M-2): sector colors now sourced from the lib/sectorColors
  // SSOT (which itself derives from lib/sectors.ts) — the previous inline
  // literal had drifted from the canonical palette for Materials, Utilities,
  // Real Estate, and Consumer Staples.
  const sectorColors = SECTOR_COLORS_BY_NAME

  // Q-168 (UX-2): the figures wait for /api/backtest; nothing else does.
  const resultsPending = (
    <p className="text-sm text-slate-400 py-6">
      {error ? 'Backtest results are unavailable; see the error above.' : 'Backtest results are loading…'}
    </p>
  )
  const excludedMembers = portfolio?.excludedMembers ?? []

  return (
    <div className="min-h-screen bg-black">
      {/* Header */}
      <div className="border-b border-slate-800 py-6" style={{ background: 'linear-gradient(180deg, #0f172a 0%, transparent 100%)' }}>
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-3 mb-1">
                <div className="w-10 h-10 shrink-0 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center text-white text-lg font-bold">
                  BT
                </div>
                <div>
                  {/* This h1 is the page's only level-1 heading. The panel headings
                      under it (OverviewTab, AnalysisTab, SectorHeatmap,
                      PeriodSplitPanel) are h2 and must STAY h2 — they read as small
                      uppercase labels, so the temptation is to demote them to h3 for
                      "visual hierarchy", but that reintroduces an h1 -> h3 skip and
                      axe fails heading-order (observed 2026-08-14, right after this
                      h1 was added to clear page-has-heading-one). Heading level is
                      structure; the size comes from the classes. */}
                  <h1 className="text-xl font-bold text-white">Institutional Backtest</h1>
                  {/* Q-139: was "5Y Walk-Forward · 56 Instruments" — nothing is re-fitted, and both numbers were hand-written.
                      Q-168 (UX-10): "Regime SSOT" was internal jargon. */}
                  <p className="text-xs text-slate-400">
                    Single pass, no look-ahead · {data ? `${results.length} instrument${results.length === 1 ? '' : 's'}` : 'instruments loading'} · Long only · Regimes from the 200-day average
                  </p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="flex items-center justify-end gap-2">
                  {/* Q-168 (Q161-R3): an ARTIFACT badge. `_cachedAt` is when this
                      result was computed — our clock, not a vendor's — so quote
                      mode read green "Live" for ~10 s and then a false "Stale"
                      that no refresh could clear inside the route's one-hour TTL.
                      (Q161-R2): mounted from the first render, before any data,
                      so a response that arrives CACHED is a transition the
                      badge announces, not a state it was born in (silent). */}
                  <DataFreshnessIndicator
                    mode="artifact"
                    ttlSec={BACKTEST_RESPONSE_TTL_SEC}
                    quoteTime={data?._cachedAt ?? null}
                    cached={data?._cached === true}
                    label="Backtest"
                  />
                  <div className="text-xs text-slate-400">Last computed</div>
                </div>
                {/* Q-168: the formatFreshness(computedAt) line under this was a
                    second freshness vocabulary (Q-114) that printed "live" off
                    our own clock for 30 s; the badge above carries the age. */}
                <div className="text-sm font-mono text-slate-300">
                  {data ? <LocalTime value={data.computedAt} withDate /> : '—'}
                </div>
              </div>
              <button
                type="button"
                onClick={refresh}
                disabled={refreshing}
                className="px-3 py-1.5 bg-slate-800 text-slate-300 text-xs rounded-lg border border-slate-700 hover:bg-slate-700 disabled:opacity-50"
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          {/* Ticker selector bar */}
          <div className="mt-4 flex flex-wrap gap-3 items-center border border-slate-800 rounded-lg px-4 py-3 bg-slate-900/40">
            <label htmlFor={filterInputId} className="text-[11px] text-slate-400 shrink-0">Filter instruments:</label>
            {/* Search input */}
            <input
              id={filterInputId}
              type="text"
              value={tickerQuery}
              onChange={(e) => setTickerQuery(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addTicker()
                }
              }}
              placeholder="e.g. AAPL, NVDA"
              className="w-40 bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500/50"
            />
            {/* Quick-add button */}
            {tickerQuery.trim() && !selectedTickers.includes(tickerQuery.trim()) && (
              <button
                type="button"
                onClick={addTicker}
                className="px-2 py-1 bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] rounded hover:bg-cyan-500/30"
              >
                + Add {tickerQuery.trim()}
              </button>
            )}
            {/* Selected tickers pills */}
            {selectedTickers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {selectedTickers.map(t => (
                  <span key={t} className="flex items-center gap-1 px-2 py-0.5 bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] rounded">
                    {t}
                    <button
                      type="button"
                      onClick={() => setSelectedTickers(prev => prev.filter(x => x !== t))}
                      aria-label={`Remove ${t} from the filter`}
                      className="text-cyan-400 hover:text-white ml-0.5 min-w-6 min-h-6 inline-flex items-center justify-center"
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </span>
                ))}
              </div>
            )}
            {selectedTickers.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTickers([])}
                className="text-[10px] text-slate-400 hover:text-slate-300 underline"
              >
                Clear all
              </button>
            )}
            {selectedTickers.length === 0 && (
              <span className="text-[10px] text-slate-400">
                {data ? `Showing all ${results.length} instruments. ` : ''}Type a ticker to filter.
              </span>
            )}
            {/* Q-168 (UX-2): /api/backtest drops a token that names no
                instrument without saying so, so a typo used to vanish into
                fewer rows or "No portfolio figures". Named here. */}
            {unmatched.length > 0 && (
              <p role="status" data-testid="unmatched-tickers" className="basis-full text-[11px] text-amber-300">
                Not in the backtest universe: {unmatched.join(', ')} — no results for {unmatched.length === 1 ? 'this ticker' : 'these tickers'}.
              </p>
            )}
          </div>

          {/* Strategy info bar. Q-105: this listed an ATR-adaptive stop, a
              trailing stop, Half-Kelly sizing and a 55% confidence threshold —
              none of which the engine had run since 2026-07-11 — and omitted the
              time exit, the only position exit it has. Derived now.
              Q-168: shown before the results arrive, said to be the DOCUMENTED
              path's rules until a response confirms which path ran. */}
          {!data || rulesForPath(data.signalPath) ? (
            <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-400 border border-slate-800 rounded-lg px-4 py-2 bg-slate-900/40">
              {ENGINE_SUMMARY.map(([label, value]) => (
                <span key={label}><span className="text-slate-400">{label}:</span> {value}</span>
              ))}
              {!data && (
                <span data-testid="rules-unconfirmed" className="text-slate-400">
                  These are the regime-only path&apos;s rules; which path produced the results is confirmed when they load.
                </span>
              )}
            </div>
          ) : (
            <p role="status" className="mt-3 text-[11px] text-amber-300 border border-amber-500/40 rounded-lg px-4 py-2 bg-amber-500/10">
              {rulesMismatchNote(data.signalPath)}
            </p>
          )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {error && (
          <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3">
            <div className="text-red-400 text-sm font-bold mb-1">Failed to load backtest</div>
            <p className="text-slate-400 text-sm mb-3">{error}</p>
            <button type="button" onClick={refresh} className="px-4 py-2 bg-slate-800 text-white rounded-lg text-sm hover:bg-slate-700">
              Retry
            </button>
          </div>
        )}

        {/* ── Key metrics strip ── (a skeleton while the backtest runs; the
            production cache miss measured ~14 s) */}
        {portfolio ? (
          <KeyMetricsStrip
            portfolio={portfolio}
            instrumentCount={results.length}
            selectionMatchedNothing={selectedTickers.length > 0 && unmatched.length === selectedTickers.length}
          />
        ) : !error ? (
          <div role="status" aria-busy="true" data-testid="kpi-skeleton" className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3" aria-hidden="true">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="h-24 rounded-xl border border-slate-800 bg-slate-900/60 motion-safe:animate-pulse" />
              ))}
            </div>
            <p className="text-slate-400 text-sm">Loading backtest data…</p>
            <p className="text-slate-400 text-xs">
              {selectedTickers.length > 0
                ? `Running the backtest for ${selectedTickers.join(', ')}.`
                : `Running the backtest over ${UNIVERSE_STOCK_COUNT} stocks and BTC (may take ~20s).`}{' '}
              The Signals tab loads separately.
            </p>
          </div>
        ) : null}

        {/* Q-063-NEW: honest WR / cost disclosure. These metrics come from the
            cost-aware engine simulation (lib/backtest/engine.ts) — see invariants
            §1c. No hardcoded WR (it drifts with each rebaseline).
            NEW-Q-1 (2026-07-06): user-facing survivorship-scope disclosure —
            mirrors lib/backtest/SIGNAL_SSOT.md. */}
        <p className="text-[11px] leading-relaxed text-slate-400">
          <span className="font-medium text-slate-400">How these are measured:</span>{' '}
          metrics come from a cost-aware simulation — trades fill at the next
          session&apos;s open (T+1) and include round-trip transaction costs of
          ≈22&nbsp;bps (11&nbsp;bps/side). <span className="text-slate-400">Win&nbsp;Rate</span>{' '}
          is the share of closed trades that ended net-profitable after those costs.{' '}
          <span className="font-medium text-slate-400">Universe note:</span>{' '}
          {selectedTickers.length === 0 ? (
            <>
              results are computed over {UNIVERSE_STOCK_COUNT} currently-listed S&amp;P large-caps, plus BTC when it can trade at this capital — a
              survivor set with no delisted names, which flatters absolute win-rate and
              return levels versus a point-in-time universe.
            </>
          ) : (
            <>
              {filterClause} currently-listed S&amp;P large-caps and BTC — a list with no delisted names, which flatters absolute
              win-rate and return levels versus a point-in-time universe.
            </>
          )}{' '}
          <span className="font-medium text-slate-400">Window:</span>{' '}
          one pass over each instrument&apos;s daily history; the first {BACKTEST_WARMUP_BARS} bars
          only warm up the 200-day average, so trading starts after them
          {tradedYears != null ? <> (about {tradedYears.toFixed(1)} years traded here)</> : null}.
          Nothing is fitted, so there is no in-sample or out-of-sample split.
        </p>

        {/* F-1/F-1a: disclose any instrument dropped from the portfolio summary
            because it has < 252 sessions of history (a stub from lib/backtest/core.ts).
            Previously such an instrument silently zeroed the entire summary; now it is
            excluded and named here. Renders only when something was excluded. */}
        {portfolio?.excludedTickers && portfolio.excludedTickers.length > 0 && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[11px] leading-relaxed text-amber-200"
          >
            <span className="font-medium text-amber-300">Excluded from portfolio summary:</span>{' '}
            {portfolio.excludedTickers.join(', ')} — insufficient price history
            (&lt;&nbsp;252&nbsp;sessions) to backtest. These instruments are omitted from
            the portfolio return and drawdown figures above; their raw candle
            counts still appear in the Instruments tab.
          </div>
        )}

        {/* Q-136: an instrument that never opened a position is not in the
            portfolio figures; say which, and why, rather than averaging in a
            flat curve as if the strategy had earned 0% on it. */}
        {portfolio?.untradeableTickers && portfolio.untradeableTickers.length > 0 && (
          <div
            role="status"
            data-testid="untradeable-disclosure"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[11px] leading-relaxed text-amber-200"
          >
            <span className="font-medium text-amber-300">Not in the portfolio figures:</span>{' '}
            {portfolio.untradeableTickers.join(', ')} — never opened a position, because one unit costs more
            than a position&apos;s allocation and positions are whole units. Their rows in the Instruments tab
            are marked; the portfolio return and drawdown above exclude them.
          </div>
        )}

        {/* Q-167 (QV-5): a member whose data stops early is no longer shifted
            into the others' dates — it is left out of the portfolio figures,
            and this is where that is said, with the date its data ends. */}
        {excludedMembers.length > 0 && (
          <div
            role="status"
            data-testid="excluded-members-disclosure"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[11px] leading-relaxed text-amber-200"
          >
            <span className="font-medium text-amber-300">Not in the portfolio figures:</span>{' '}
            {excludedMembers.map((m) => (
              m.reason === 'stale'
                ? `${m.ticker} (data ends ${m.lastBarDate ?? 'unknown'}, ${m.sessionsBehind} sessions behind the others)`
                : `${m.ticker} (no usable dates)`
            )).join(', ')}. These cannot be lined up with the dates the rest of the portfolio covers without
            inventing prices, so every portfolio figure above (return, excess vs B&amp;H, drawdown, win rate and
            trade count) excludes them, and so do the equity chart, the Trades tab and the Analysis tab. Their own
            rows in the Instruments tab are unchanged.
          </div>
        )}

        {/* ── Tabs ── Q-168 (UX-9): the shared WAI-ARIA primitive (roving
            tabindex, arrow keys, tabpanels). Signals has its own fetch
            (/api/backtest/live) and never waits on /api/backtest. */}
        <Tabs<TabId>
          aria-label="Backtest views"
          value={activeTab}
          onValueChange={setActiveTab}
          panelClassName="mt-6"
          items={[
            {
              id: 'overview',
              label: 'Overview',
              content: data && portfolio ? (
                <OverviewTab
                  results={results}
                  sectorSummary={portfolio.sectorSummary}
                  initialCapital={INITIAL_CAPITAL}
                  signalPath={data.signalPath}
                  excludedMembers={excludedMembers}
                />
              ) : resultsPending,
            },
            {
              id: 'instruments',
              label: 'Instruments',
              content: data ? <InstrumentTable results={results} sectorColors={sectorColors} /> : resultsPending,
            },
            {
              id: 'trades',
              label: 'Trades',
              content: data ? <PortfolioTradeLog results={results} excludedMembers={excludedMembers} /> : resultsPending,
            },
            { id: 'signals', label: 'Signals', content: <LiveSignalsPanel /> },
            {
              id: 'analysis',
              label: 'Analysis',
              content: data ? <AnalysisTab results={results} sectorColors={sectorColors} excludedMembers={excludedMembers} /> : resultsPending,
            },
          ]}
        />
      </div>
    </div>
  )
}
