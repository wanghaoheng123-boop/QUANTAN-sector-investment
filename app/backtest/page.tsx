'use client'

import { LocalTime } from '@/components/LocalTime'
import { useState, useEffect, useCallback } from 'react'
import { DataFreshnessIndicator } from '@/components/DataFreshnessIndicator'
import { apiUrl } from '@/lib/apiBase'
import InstrumentTable from '@/components/backtest/InstrumentTable'
import { PortfolioTradeLog } from '@/components/backtest/PortfolioTradeLog'
import type { BacktestResult, ExcludedMember, PortfolioWindow, StalenessAssessment } from '@/lib/backtest/engine'
import { formatFreshness } from '@/lib/format'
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
    // CDN-cached responses from before the fields existed; not rendered on
    // this page yet (the strip is Q-168's).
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

export default function BacktestPage() {
  const [data, setData] = useState<BacktestData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'overview' | 'instruments' | 'trades' | 'signals' | 'analysis'>('overview')
  const [refreshing, setRefreshing] = useState(false)
  // Ticker selector state
  const [selectedTickers, setSelectedTickers] = useState<string[]>([])
  const [tickerQuery, setTickerQuery] = useState('')

  // Phase 14 wave 9: accept an optional AbortSignal so rapid selectedTickers
  // changes don't race. Prior code could resolve out-of-order — the older
  // fetch sometimes won the race and overwrote state with stale data.
  const fetchData = useCallback(async (showRefresh = false, tickers?: string[], signal?: AbortSignal) => {
    if (showRefresh) setRefreshing(true)
    try {
      const url = tickers && tickers.length > 0
        ? apiUrl(`/api/backtest?tickers=${tickers.join(',')}`)
        : apiUrl('/api/backtest')
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json: BacktestData = await res.json()
      // Re-check signal before committing state — if the effect was torn down
      // while the response was in flight, do NOT update.
      if (signal?.aborted) return
      setData(json)
      setError(null)
    } catch (e) {
      // AbortError is expected on rapid re-fetch — swallow silently.
      if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) return
      setError(e instanceof Error ? e.message : 'Failed to load backtest data')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchData(false, selectedTickers.length > 0 ? selectedTickers : undefined, controller.signal)
    return () => controller.abort()
  }, [fetchData, selectedTickers])

  if (loading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-slate-500 border-t-cyan-400 rounded-full animate-spin mx-auto mb-4" />
          <p className="text-slate-400 text-sm">Loading backtest data…</p>
          <p className="text-slate-400 text-xs mt-1">Running the backtest over {UNIVERSE_STOCK_COUNT} stocks and BTC (may take ~20s)</p>
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center max-w-sm">
          <div className="text-red-400 text-lg font-bold mb-2">Failed to load backtest</div>
          <p className="text-slate-400 text-sm mb-4">{error ?? 'Unknown error'}</p>
          <button onClick={() => fetchData(true)} className="px-4 py-2 bg-slate-800 text-white rounded-lg text-sm hover:bg-slate-700">
            Retry
          </button>
        </div>
      </div>
    )
  }

  const { results, portfolio, computedAt } = data
  const sectorSummary = portfolio.sectorSummary
  // Q-139: the traded window, from the data rather than a "5Y" label — the
  // history start is pinned (Q-102), so its length grows every week.
  const stockCandles = data.instruments.filter(i => i.ticker !== 'BTC' && i.candles > BACKTEST_WARMUP_BARS).map(i => i.candles).sort((a, b) => a - b)
  const tradedYears = stockCandles.length > 0
    ? (stockCandles[Math.floor(stockCandles.length / 2)] - BACKTEST_WARMUP_BARS) / 252
    : null
  const INITIAL_CAPITAL = 100_000

  // Phase 14 (R5-M-2): sector colors now sourced from the lib/sectorColors
  // SSOT (which itself derives from lib/sectors.ts) — the previous inline
  // literal had drifted from the canonical palette for Materials, Utilities,
  // Real Estate, and Consumer Staples.
  const sectorColors = SECTOR_COLORS_BY_NAME

  return (
    <div className="min-h-screen bg-black">
      {/* Header */}
      <div className="border-b border-slate-800 py-6" style={{ background: 'linear-gradient(180deg, #0f172a 0%, transparent 100%)' }}>
        <div className="max-w-7xl mx-auto px-4">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-3 mb-1">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center text-white text-lg font-bold">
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
                  {/* Q-139: was "5Y Walk-Forward · 56 Instruments" — nothing is re-fitted, and both numbers were hand-written. */}
                  <p className="text-xs text-slate-400">Single pass, no look-ahead · {results.length} instrument{results.length === 1 ? '' : 's'} · Long only · Regimes from the 200-day average</p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="flex items-center justify-end gap-2">
                  <DataFreshnessIndicator
                    quoteTime={data._cachedAt ?? null}
                    cached={data._cached === true}
                    label="Response"
                  />
                  <div className="text-xs text-slate-400">Last computed</div>
                </div>
                <div className="text-sm font-mono text-slate-300"><LocalTime value={computedAt} withDate /></div>
                <div className="text-[10px] text-slate-400">{formatFreshness(computedAt)}{/* Q-114: computedAt is when WE ran the backtest, not a vendor stamp. */}</div>
              </div>
              <button
                onClick={() => fetchData(true, selectedTickers.length > 0 ? selectedTickers : undefined)}
                disabled={refreshing}
                className="px-3 py-1.5 bg-slate-800 text-slate-300 text-xs rounded-lg border border-slate-700 hover:bg-slate-700 disabled:opacity-50"
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          {/* Ticker selector bar */}
          <div className="mt-4 flex flex-wrap gap-3 items-center border border-slate-800 rounded-lg px-4 py-3 bg-slate-900/40">
            <span className="text-[11px] text-slate-400 shrink-0">Instruments:</span>
            {/* Search input */}
            <input
              type="text"
              value={tickerQuery}
              onChange={(e) => setTickerQuery(e.target.value.toUpperCase())}
              placeholder="Search ticker (e.g. AAPL, NVDA)"
              className="w-40 bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-cyan-500/50"
            />
            {/* Quick-add button */}
            {tickerQuery && !selectedTickers.includes(tickerQuery) && (
              <button
                onClick={() => {
                  if (tickerQuery.trim()) {
                    setSelectedTickers(prev => [...prev, tickerQuery.trim()])
                    setTickerQuery('')
                  }
                }}
                className="px-2 py-1 bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] rounded hover:bg-cyan-500/30"
              >
                + Add {tickerQuery}
              </button>
            )}
            {/* Selected tickers pills */}
            {selectedTickers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {selectedTickers.map(t => (
                  <span key={t} className="flex items-center gap-1 px-2 py-0.5 bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] rounded">
                    {t}
                    <button onClick={() => setSelectedTickers(prev => prev.filter(x => x !== t))} className="text-cyan-400 hover:text-white ml-0.5">×</button>
                  </span>
                ))}
              </div>
            )}
            {selectedTickers.length > 0 && (
              <button
                onClick={() => setSelectedTickers([])}
                className="text-[10px] text-slate-400 hover:text-slate-300 underline"
              >
                Clear all
              </button>
            )}
            {selectedTickers.length === 0 && (
              <span className="text-[10px] text-slate-400">Showing all {results.length} instruments. Type a ticker to filter.</span>
            )}
          </div>

          {/* Strategy info bar. Q-105: this listed an ATR-adaptive stop, a
              trailing stop, Half-Kelly sizing and a 55% confidence threshold —
              none of which the engine had run since 2026-07-11 — and omitted the
              time exit, the only position exit it has. Derived now. */}
          {rulesForPath(data.signalPath) ? (
              <div className="flex flex-wrap gap-4 text-[11px] text-slate-400 border border-slate-800 rounded-lg px-4 py-2 bg-slate-900/40">
            {ENGINE_SUMMARY.map(([label, value]) => (
              <span key={label}><span className="text-slate-400">{label}:</span> {value}</span>
            ))}
          </div>
            ) : (
              <p role="status" className="text-[11px] text-amber-300 border border-amber-500/40 rounded-lg px-4 py-2 bg-amber-500/10">
                {rulesMismatchNote(data.signalPath)}
              </p>
            )}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {/* ── Key metrics strip ── */}
        <KeyMetricsStrip portfolio={portfolio} instrumentCount={results.length} />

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
          results are computed over {UNIVERSE_STOCK_COUNT} currently-listed S&amp;P large-caps, plus BTC when it can trade at this capital — a
          survivor set with no delisted names, which flatters absolute win-rate and
          return levels versus a point-in-time universe.{' '}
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
        {portfolio.excludedTickers && portfolio.excludedTickers.length > 0 && (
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
        {portfolio.untradeableTickers && portfolio.untradeableTickers.length > 0 && (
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
        {portfolio.excludedMembers && portfolio.excludedMembers.length > 0 && (
          <div
            role="status"
            data-testid="excluded-members-disclosure"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[11px] leading-relaxed text-amber-200"
          >
            <span className="font-medium text-amber-300">Not in the portfolio figures:</span>{' '}
            {portfolio.excludedMembers.map((m) => (
              m.reason === 'stale'
                ? `${m.ticker} (data ends ${m.lastBarDate ?? 'unknown'}, ${m.sessionsBehind} sessions behind the others)`
                : `${m.ticker} (no usable dates)`
            )).join(', ')}. These cannot be lined up with the dates the rest of the portfolio covers without
            inventing prices, so every portfolio figure above (return, excess vs B&amp;H, drawdown, win rate and
            trade count) excludes them, and so do the equity chart, the Trades tab and the Analysis tab. Their own
            rows in the Instruments tab are unchanged.
          </div>
        )}

        {/* ── Tabs ── */}
        <div role="tablist" className="flex flex-wrap gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800 w-fit">
          {(['overview', 'instruments', 'trades', 'signals', 'analysis'] as const).map(tab => (
            <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-1.5 text-xs rounded-md transition-all capitalize ${
                activeTab === tab ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-300'
              }`}>
              {tab}
            </button>
          ))}
        </div>

        {/* ── Tab content ── */}
        {activeTab === 'overview' && (
          <OverviewTab
            results={results}
            sectorSummary={sectorSummary}
            initialCapital={INITIAL_CAPITAL}
            signalPath={data.signalPath}
            excludedMembers={portfolio.excludedMembers ?? []}
          />
        )}

        {activeTab === 'instruments' && (
          <InstrumentTable results={results} sectorColors={sectorColors} />
        )}

        {activeTab === 'trades' && (
          <PortfolioTradeLog results={results} excludedMembers={portfolio.excludedMembers ?? []} />
        )}

        {activeTab === 'signals' && (
          <LiveSignalsPanel />
        )}

        {activeTab === 'analysis' && (
          <AnalysisTab results={results} sectorColors={sectorColors} excludedMembers={portfolio.excludedMembers ?? []} />
        )}
      </div>
    </div>
  )
}
