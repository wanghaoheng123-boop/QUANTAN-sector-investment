/**
 * GET /api/backtest
 * Returns full backtest results for all 56 instruments (55 sector stocks + BTC).
 * Reads from locally pre-fetched JSON data files (scripts/backtestData/).
 * Cached for 1 hour. Filter with ?tickers=AAPL,NVDA
 *
 * POST /api/backtest — recompute (clears cache)
 */

import { NextResponse } from 'next/server'
import { SECTORS } from '@/lib/sectors'
import { canonicalSecurityId } from '@/lib/data/securityId'
import { loadStockHistory, loadBtcHistory, availableTickers } from '@/lib/backtest/dataLoader'
import {
  backtestInstrument,
  aggregatePortfolio,
  type AnnualisationBasis,
  type EngineBaseRateCounts,
  type ExcludedMember,
  type PortfolioExposure,
  type PortfolioWindow,
  type PortfolioWinRateInterval,
  type SharpeBasis,
  type StalenessAssessment,
} from '@/lib/backtest/engine'
import { engineBaseRate } from '@/lib/backtest/engineBaseRate'
import { enhancedSignalEnabled } from '@/lib/featureFlags'
import type { SignalPath } from '@/lib/backtest/strategyDescription'
import { validateCsrf } from '@/lib/api/csrf'
import { applyRateLimit } from '@/lib/api/rateLimit'
import { normalizeTicker, sanitizeError } from '@/lib/api/sanitize'

const MAX_FILTER_TICKERS = 100

// ─── In-memory cache ──────────────────────────────────────────────────────────

let cache: { data: unknown; timestamp: number } | null = null
const CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour

// Fix (api-resilience): in-flight promise guard prevents concurrent cold GET
// requests from each spawning an independent full backtest computation. Without
// this, N simultaneous requests each pay the full compute cost and the last one
// to finish wins — wasting CPU and potentially returning stale data for most
// callers. With the guard, all concurrent cold requests await the same Promise.
let computing: ReturnType<typeof runBacktest> | null = null

// ─── Wire shape ──────────────────────────────────────────────────────────────

/**
 * Q-121: fields dropped from the RESPONSE after aggregation has consumed them.
 *
 * `bnhCurve` and `dailyReturns` are per-instrument time series ~1074 points
 * long. They are 26.73 kB of the ~41 kB each result decodes to — together 56%
 * of the whole payload — and the browser never reads either one.
 *
 * Measured, not assumed (the ticket's own criterion was "diff the consumed key
 * set, do not eyeball it"): every result was wrapped in a recording Proxy on
 * production and the page driven through all five tabs. The keys it actually
 * read were ticker, sector, equityCurve, closedTrades' siblings and the scalar
 * metrics — never these two.
 *
 * `bnhCurve` is NOT dead server-side: `aggregatePortfolio` walks it to compute
 * the aligned `portfolio.bnhAvg` and therefore `alpha` (lib/backtest/engine.ts
 * :199-213). That is why the strip happens HERE, after aggregation, rather than
 * in core.ts — the curve is a server-side intermediate, and only its scalar
 * result needs to cross the wire.
 *
 * `closedTrades` also measured as never-read, and is deliberately KEPT: it is
 * only 1.32 kB per result, and a tab named "trades" warrants stronger evidence
 * than a click sweep before its data is removed.
 */
// Q-167: `equityDates` and `positionValueCurve` are server-side intermediates
// of the dated combine and the exposure profile, the same kind as bnhCurve —
// as date strings they would add ~700 kB to the response and undo Q-121.
type OmittedFromWire = 'bnhCurve' | 'dailyReturns' | 'equityDates' | 'positionValueCurve'

type WireResult = Omit<ReturnType<typeof backtestInstrument>, OmittedFromWire> & { equityFrom: string | null }

function toWireResult(r: ReturnType<typeof backtestInstrument>): WireResult {
  const {
    bnhCurve: _bnhCurve, dailyReturns: _dailyReturns,
    equityDates, positionValueCurve: _positionValueCurve,
    ...wire
  } = r
  return { ...wire, equityFrom: equityDates[0] ?? null }
}

// ─── Run backtest ────────────────────────────────────────────────────────────

async function runBacktest(filterTickers?: string[]): Promise<{
  runId: string
  computedAt: string
  dataSource: 'local'
  /** Q-134: the signal path that produced these results. */
  signalPath: SignalPath
  instruments: { ticker: string; sector: string; candles: number }[]
  results: WireResult[]
  portfolio: {
    /**
     * MIGRATION (Q-167 F2): avgReturn, avgAnnReturn, bnhAvg, alpha,
     * maxPortfolioDd, initialCapital and finalCapital are null (were 0) when
     * the dated combine could not run; `portfolioUnavailableReason` says why.
     */
    avgReturn: number | null
    avgAnnReturn: number | null
    bnhAvg: number | null
    alpha: number | null
    /**
     * MIGRATION (Q-143): excess Sharpe/Sortino on invested capital of the dated
     * combine (was the idle-cash hurdle). Non-null only with every comparator
     * field below — the corrected figure is never shipped alone.
     */
    sharpeRatio: number | null
    sortinoRatio: number | null
    /** Q-143: equal-weight basket of the same members, same window, same construction, w = 1. */
    comparatorSharpe: number | null
    comparatorSortino: number | null
    /** Q-143: iid difference, its SE and z (Jobson & Korkie 1981 / Memmel 2003). */
    sharpeDiff: number | null
    sharpeDiffSE: number | null
    sharpeDiffZ: number | null
    /** Q-143: `exposure.avgGross`, flat beside the Sharpe it qualifies. */
    avgGrossExposure: number | null
    /** Q-143: the basket held at the strategy's own invested share, compounded. */
    timingMatchedReturn: number | null
    /** Q-143: iid/Lo values, rf and its source, window start, observations. */
    sharpeBasis: SharpeBasis | null
    maxPortfolioDd: number | null
    /** MIGRATION (Q-167, QV-2): null when no included instrument closed a trade (was 0). */
    winRate: number | null
    profitFactor: number
    avgTradeReturn: number
    totalTrades: number
    totalInstruments: number
    sectorSummary: Record<string, { totalReturn: number; annReturn: number; tickers: string[] }>
    initialCapital: number | null
    finalCapital: number | null
    /** Q-167 F2: why the curve-derived figures above are null; null when computed. */
    portfolioUnavailableReason: string | null
    excludedTickers: string[]
    untradeableTickers: string[]
    /** Q-167: members outside the dated combine (stale data / no usable dates), with last bar date. */
    excludedMembers: ExcludedMember[]
    /** Q-167 F5: whether members were tested for stale data (needs >= 3), and against what. */
    staleness: StalenessAssessment
    /** Q-167: elapsed-calendar-time annualisation of the portfolio figures; null if the combine did not run. */
    annualisationBasis: AnnualisationBasis | null
    /** Q-167 R9: dated window of the figures, B&H start, and which member(s) set the window end. */
    portfolioWindow: PortfolioWindow | null
    /** Q-167: share of capital actually in positions, on the dated combine; null if unavailable. */
    exposure: PortfolioExposure | null
    /** Q-167: unconditional same-mechanics win rate on the included members — the null for winRate. */
    baseRateWinRate: number | null
    /** Q-167: the counts behind baseRateWinRate (overlapping holds: a count, not an independent sample). */
    baseRateSample: EngineBaseRateCounts | null
    /**
     * Q-167: iid and cluster-adjusted Wilson interval on winRate, with n and
     * n_eff; `clusterUnit` and `rhoEstimator` say what the clusters and rho are.
     */
    winRateInterval: PortfolioWinRateInterval | null
  }
}> {
  const instruments: { ticker: string; sector: string; candles: number }[] = []
  const results: ReturnType<typeof backtestInstrument>[] = []
  // Q-167 U3: the engine-horizon base rate needs the rows, which only exist
  // here; the aggregator pools these counts over the members it includes.
  const baseRateByTicker = new Map<string, EngineBaseRateCounts>()

  // Check what's available locally
  const localTickers = availableTickers()
  const available = new Set(localTickers.map(t => t.toUpperCase()))

  for (const sector of SECTORS) {
    for (const ticker of sector.topHoldings) {
      if (filterTickers && !filterTickers.includes(canonicalSecurityId(ticker) ?? ticker)) continue
      if (!available.has(ticker.toUpperCase())) {
        instruments.push({ ticker, sector: sector.name, candles: 0 })
        continue
      }
      const rows = loadStockHistory(ticker)
      instruments.push({ ticker, sector: sector.name, candles: rows.length })
      if (rows.length >= 100) {
        results.push(backtestInstrument(ticker, sector.name, rows))
        baseRateByTicker.set(ticker, engineBaseRate(rows))
      }
    }
  }

  // BTC
  if (!filterTickers || filterTickers.includes('BTC')) {
    const btcRows = loadBtcHistory()
    instruments.push({ ticker: 'BTC', sector: 'Crypto', candles: btcRows.length })
    if (btcRows.length >= 100) {
      results.push(backtestInstrument('BTC', 'Crypto', btcRows))
      baseRateByTicker.set('BTC', engineBaseRate(btcRows))
    }
  }

  const portfolio = aggregatePortfolio(results, { baseRateByTicker })

  // Reshape to what the frontend expects. bnhAvg now comes from the aggregator so
  // it stays consistent with `alpha` (both averaged over the same combinable set,
  // excluding < 252-bar stubs) instead of being recomputed over all results.
  return {
    runId: `run_${Date.now()}`,
    computedAt: new Date().toISOString(),
    dataSource: 'local',
    // Q-134: read at RUN time, so the label cannot disagree with the engine.
    signalPath: enhancedSignalEnabled() ? 'enhanced' : 'regime-only',
    instruments,
    // Strip AFTER aggregatePortfolio above — it reads bnhCurve.
    results: results.map(toWireResult),
    portfolio: {
      avgReturn: portfolio.totalReturn,
      avgAnnReturn: portfolio.annualizedReturn,
      bnhAvg: portfolio.bnhAvg,
      alpha: portfolio.alpha,  // FIX C2: True portfolio alpha from combined equity
      sharpeRatio: portfolio.sharpeRatio,
      sortinoRatio: portfolio.sortinoRatio,
      comparatorSharpe: portfolio.comparatorSharpe,
      comparatorSortino: portfolio.comparatorSortino,
      sharpeDiff: portfolio.sharpeDiff,
      sharpeDiffSE: portfolio.sharpeDiffSE,
      sharpeDiffZ: portfolio.sharpeDiffZ,
      avgGrossExposure: portfolio.avgGrossExposure,
      timingMatchedReturn: portfolio.timingMatchedReturn,
      sharpeBasis: portfolio.sharpeBasis,
      maxPortfolioDd: portfolio.maxDrawdown,
      winRate: portfolio.winRate,
      profitFactor: portfolio.profitFactor,
      avgTradeReturn: portfolio.avgTradeReturn,
      totalTrades: portfolio.totalTrades,
      totalInstruments: portfolio.totalInstruments,
      sectorSummary: portfolio.sectorReturns,
      initialCapital: portfolio.initialCapital,
      finalCapital: portfolio.finalCapital,
      portfolioUnavailableReason: portfolio.portfolioUnavailableReason,
      excludedTickers: portfolio.excludedTickers,
      untradeableTickers: portfolio.untradeableTickers,
      excludedMembers: portfolio.excludedMembers,
      staleness: portfolio.staleness,
      annualisationBasis: portfolio.annualisationBasis,
      portfolioWindow: portfolio.portfolioWindow,
      exposure: portfolio.exposure,
      baseRateWinRate: portfolio.baseRateWinRate,
      baseRateSample: portfolio.baseRateSample,
      winRateInterval: portfolio.winRateInterval,
    },
  }
}

// ─── Route handlers ───────────────────────────────────────────────────────────

export async function GET(request: Request) {
  // Rate limit: 30 req/min per IP
  const rateLimitResponse = await applyRateLimit(request, 'backtest', { maxRequests: 30, windowSeconds: 60 })
  if (rateLimitResponse) return rateLimitResponse

  const { searchParams } = new URL(request.url)
  const tickersParam = searchParams.get('tickers')
  // Phase 13 S2 (F7.3): validate + cap each ticker. Drop invalid tokens
  // silently — fail-closed style. Cap total to avoid amplification.
  // I6 (Q110-P1, 2026-09-05) — identity goes through the SSOT, once.
  // `?tickers=BRK-B` returned `instruments: []` with a 200 and no error, while
  // `?tickers=BRK.B` returned the row: the universe writes `BRK.B`, the fixture
  // on disk is `BRK-B.json`, and this route compared the raw token against
  // `sector.topHoldings` with no canonicalisation. `lib/data/securityId.ts` is
  // the SSOT that `Q-080` built for exactly this, and ZERO routes under
  // `app/api/` imported it — I6 was consistent everywhere except the layer the
  // public actually calls.
  const filterTickers = tickersParam
    ? tickersParam
        .split(',')
        .map((t) => normalizeTicker(t))
        .filter((t): t is string => t != null)
        .map((t) => canonicalSecurityId(t))
        .filter((t): t is string => t != null)
        .slice(0, MAX_FILTER_TICKERS)
    : undefined

  // Fix (api-resilience): add Cache-Control to match the 1-hour cache TTL intent.
  // Previously success paths returned no cache headers, so CDN/proxies would not
  // cache the response even though the module-level `cache` gates recomputes.
  const CACHE_HEADERS = { 'Cache-Control': 's-maxage=3600, stale-while-revalidate=7200' }

  // I2 (Q110-P2, 2026-09-05) — a stored copy must say it is one. This route
  // served `_cache` verbatim with nothing in the payload marking it, so a
  // value up to the TTL old was indistinguishable from a live one. It was
  // invisible to the I2 guard because that guard's producer set was "routes
  // that already set `_cached`" — the violation defined itself out of scope.
  //
  // This TTL is ONE HOUR, so a bare boolean is the wrong affordance here: the
  // honest signal is the age, and `_cachedAt` supplies it to the freshness
  // badge. A user looking at an hour-old full backtest should be told how old,
  // not merely that a cache was involved.
  if (!filterTickers && cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
    return NextResponse.json(
      { ...(cache.data as object), _cached: true, _cachedAt: cache.timestamp },
      { headers: CACHE_HEADERS },
    )
  }

  try {
    let data: Awaited<ReturnType<typeof runBacktest>>
    if (!filterTickers) {
      // Coalesce concurrent cold requests onto one computation.
      if (!computing) {
        computing = runBacktest().finally(() => { computing = null })
      }
      data = await computing
      cache = { data, timestamp: Date.now() }
    } else {
      data = await runBacktest(filterTickers)
    }
    return NextResponse.json({ ...data, _cached: false, _cachedAt: Date.now() }, { headers: CACHE_HEADERS })
  } catch (e) {
    console.error('[api/backtest] error:', e)
    const message = sanitizeError(e)
    return NextResponse.json(
      { error: 'Backtest failed', ...(message ? { message } : {}) },
      { status: 500 },
    )
  }
}

// Phase 13 S2 (DoS hardening): POST clears the 1-hour cache and triggers a
// full recompute. Tighter rate limit than GET — anyone hitting POST forces
// expensive aggregation across 56 instruments. Rate-limited at 3 req/min.
export async function POST(request: Request) {
  if (!validateCsrf(request)) {
    return NextResponse.json({ error: 'csrf_invalid' }, { status: 403 })
  }
  const rateLimitResponse = await applyRateLimit(request, 'backtest-recompute', {
    maxRequests: 3,
    windowSeconds: 60,
  })
  if (rateLimitResponse) return rateLimitResponse

  cache = null
  try {
    const data = await runBacktest()
    cache = { data, timestamp: Date.now() }
    return NextResponse.json({ status: 'ok', computedAt: data.computedAt })
  } catch (e) {
    console.error('[api/backtest POST] recompute failed:', e)
    const message = sanitizeError(e)
    return NextResponse.json(
      { error: 'Recompute failed', ...(message ? { message } : {}) },
      { status: 500 },
    )
  }
}
