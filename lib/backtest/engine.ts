/**
 * Backtest engine — portfolio aggregation + walk-forward re-exports.
 * Single-instrument loop lives in `lib/backtest/core.ts` (breaks engine↔walkForward cycle).
 */

import { backtestRiskFreeRate } from '@/lib/quant/riskFreeRate'
import { excessReturns } from '@/lib/quant/excessSharpe'
import {
  meanPairwiseCorrelation,
  tradingDayOrdinals,
  holdingPeriodBlockSizes,
} from '@/lib/quant/effectiveSampleSize'
import {
  clusteredWinRateInterval,
  type ClusteredWinRateInterval,
} from '@/lib/quant/winRateInterval'
import { netCashPnl } from './core'
import { exposureProfile } from './exposure'
import { poolEngineBaseRates, type EngineBaseRateCounts } from './engineBaseRate'
import { NO_SHARPE, pairedSharpeFields, type SharpeBasis } from './sharpeReport'
import { ENGINE_MAX_HOLD_DAYS } from './strategyConstants'

export {
  TX_COST_BPS_PER_SIDE,
  TX_COST_PCT_PER_SIDE,
  BACKTEST_WARMUP_BARS,
  computeBuyAndHoldReturn,
  backtestInstrument,
  tradingDaysPerYear,
} from './core'
export type { OhlcvRow, Trade, BacktestResult } from './core'
export type { EngineBaseRateCounts } from './engineBaseRate'
export type { SharpeBasis } from './sharpeReport'
export type { PeriodStats } from './periodSplit'
export type { ClusteredWinRateInterval } from '@/lib/quant/winRateInterval'

import type { BacktestResult } from './core'
import { isUntradeable } from './resultFlags'

// ─── Portfolio aggregator ─────────────────────────────────────────────────────

/**
 * Q-167 (QV-5): a combinable member whose LAST LOADED BAR is more than this
 * many sessions behind the reference last date is excluded from every
 * portfolio figure and disclosed in `excludedMembers`.
 *
 * Why 3: a member inside the tolerance is NOT forward-filled — it truncates the
 * common window to its own last date instead — so the cost of tolerance is a
 * few sessions of window, and the cost of zero tolerance is dropping a member
 * for one late print. Three sessions allows a late print plus an exchange
 * holiday. A member 5 sessions stale (CAT at a63199e) or 34 (CAT at fd803af)
 * is well past it.
 *
 * Sessions are counted on the union of the dates of the REGULAR-WEEKDAY
 * members (those with no weekend marks), or of all members if there are none
 * — so a 7-day (crypto) member's Saturday and Sunday cannot turn a 2-session
 * equity lag into 4 (Q-167 red-team F5). The repo has no exchange holiday
 * calendar (CLAUDE.md I2), so none is assumed.
 */
export const STALE_MEMBER_MAX_SESSIONS = 3

/**
 * Q-167 F5: staleness is judged against a reference last date only when at
 * least this many dated members exist. The reference is the upper median of
 * the members' last dates; with two members the upper median IS the maximum,
 * so the fresher of the two would decide — one member refreshed a week ahead
 * would make the other "stale". With fewer, nothing is excluded for staleness
 * (a lagging member truncates the common window instead, no forward fill) and
 * `staleness.assessed` is false with the reason.
 */
export const STALENESS_MIN_MEMBERS = 3

/**
 * Q-167 F1: the win-rate interval's clusters are blocks of ONE HOLDING PERIOD
 * on the trading-day axis — entry fill to exit fill is ENGINE_MAX_HOLD_DAYS + 1
 * bars — the rule `lib/quant/effectiveSampleSize.ts` states and the benchmark
 * applies (BLOCK_BARS = hold + 1). Calendar months were too small a block:
 * trades in adjacent months still overlap most of their holds, and smaller
 * clusters make n_eff too generous.
 */
export const WIN_RATE_CLUSTER_BARS = ENGINE_MAX_HOLD_DAYS + 1

/** What the intra-cluster correlation in `winRateInterval` actually is. */
export const WIN_RATE_RHO_ESTIMATOR =
  'mean pairwise correlation of daily buy-and-hold returns — a proxy for trade-outcome correlation'

/**
 * Days per year for annualising by elapsed calendar time: the Julian year,
 * the actuarial convention for day-count-free annualisation (it averages the
 * leap-year cycle).
 */
export const DAYS_PER_YEAR = 365.25

const DAY_MS = 86_400_000

/** Why a combinable member is outside the dated combine (Q-167). */
export interface ExcludedMember {
  ticker: string
  /**
   * 'stale'   — its last bar is more than STALE_MEMBER_MAX_SESSIONS sessions
   *             behind the reference last date.
   * 'undated' — it carries no usable dated series (equityDates missing,
   *             misaligned with equityCurve/positionValueCurve, or not strictly
   *             increasing), so it cannot be placed on the calendar at all.
   */
  reason: 'stale' | 'undated'
  lastBarDate: string | null
  /** Sessions behind the reference last date; null when undated. */
  sessionsBehind: number | null
}

/** How the portfolio's figures were annualised (Q-167, EX-6). */
export interface AnnualisationBasis {
  method: 'elapsed-calendar-days'
  /** First and last date of the dated common window. */
  startDate: string
  endDate: string
  elapsedDays: number
  /** elapsedDays / DAYS_PER_YEAR. */
  years: number
  /**
   * Observed return intervals per elapsed year on the common window — the
   * periodicity Sharpe/Sortino are annualised with. Measured, so membership
   * (a crypto member's 7-day calendar) cannot switch it.
   */
  periodsPerYear: number
}

/** Whether, and against what, members were tested for stale data (Q-167 F5). */
export interface StalenessAssessment {
  assessed: boolean
  /** Why it was not assessed; null when it was. */
  notAssessedReason: string | null
  /** Upper median of the dated members' last-bar dates; null when not assessed. */
  referenceLastDate: string | null
  /** Which dates sessions were counted on; null when not assessed. */
  sessionCalendar: 'regular-weekday-members' | 'all-members' | null
  maxSessionsBehind: number
}

/**
 * The dated window the portfolio figures cover, and what set its end
 * (Q-167 R9). A lagging member that is not excluded — staleness not assessed,
 * or within tolerance, or the reference itself — truncates the window to its
 * own last date rather than being filled forward; this says so.
 */
export interface PortfolioWindow {
  /** First and last date of the dated common window (strategy equity). */
  startDate: string
  endDate: string
  /** First date of the buy-and-hold comparator: the first common date that is no member's seed (R7). */
  bnhStartDate: string
  /** Latest last-bar date among the included members. */
  newestLastBarDate: string
  /** Sessions from endDate to newestLastBarDate, on the same session calendar as staleness. */
  endSessionsBehindNewest: number
  /** Included members whose last mark is the window end — the ones that set it. */
  endSetBy: string[]
}

/** `ClusteredWinRateInterval` plus what the clusters and rho are (Q-167 F1). */
export type PortfolioWinRateInterval = ClusteredWinRateInterval & {
  /** e.g. 'holding-period-block-61': blocks of 61 bars on the trading-day axis. */
  clusterUnit: string
  rhoEstimator: string
}

/** Capital actually at risk on the dated combine (Q-167 U4, EX-2). */
export interface PortfolioExposure {
  /** Mean over dated marks of Σ position value / Σ equity. */
  avgGross: number
  maxGross: number
  /** Share of dated marks on which ANY member held a position. */
  anyPositionShare: number
  /** Mean over members of each member's share of marks with a position open. */
  timeInMarket: number
  timeInMarketByTicker: Record<string, number>
  /** Mean and max of Σ position value, in the curves' currency. */
  avgDeployed: number
  maxDeployed: number
}

export interface PortfolioSummary {
  /**
   * MIGRATION (Q-167 F2): every figure read off the combined curve —
   * totalReturn, annualizedReturn, maxDrawdown, initialCapital, finalCapital,
   * bnhAvg, alpha — is null when the dated combine could not run, with the
   * reason in `portfolioUnavailableReason`. They were 0, which rendered as
   * "+0.00%" wherever a surface checked only the instrument count.
   */
  totalReturn: number | null
  annualizedReturn: number | null
  /**
   * MIGRATION (Q-143, 2026-12-05): excess Sharpe on INVESTED capital of the
   * dated combine, D_t = r_t − W_{t−1}·rf with W = Σ position value / Σ equity
   * (Sharpe 1994), headline min(iid, Lo 2002), from the comparator's start
   * (`portfolioWindow.bnhStartDate`). Was (mean(r) − rf)/sd(r) on the
   * mostly-cash combined ledger (−5.41 on the committed fixtures). Non-null
   * ONLY with `comparatorSharpe`, `sharpeDiff`, `sharpeDiffSE`, `sharpeDiffZ`
   * and `avgGrossExposure` (owner decision 2026-11-19; I5).
   */
  sharpeRatio: number | null
  /** MIGRATION (Q-143): Sortino on the same D, target 0; paired with `comparatorSortino`. */
  sortinoRatio: number | null
  /**
   * Q-143: the equal-weight basket of the SAME included members — equal
   * dollars in each at the comparator start, then held, dividends reinvested
   * (its total return over the window is `bnhAvg`) — on the same construction
   * with w = 1, over the same dated intervals.
   */
  comparatorSharpe: number | null
  comparatorSortino: number | null
  /** Q-143: iid strategy − iid basket Sharpe, annualised (Jobson & Korkie 1981 / Memmel 2003). */
  sharpeDiff: number | null
  sharpeDiffSE: number | null
  sharpeDiffZ: number | null
  /** Q-143: `exposure.avgGross` — the invested share the Sharpe is shown with. */
  avgGrossExposure: number | null
  /**
   * Q-143: the basket held at the strategy's own invested share,
   * Π(1 + W_{t−1}·R^basket_t) − 1 over the comparator window — the compounded
   * form of Σ W_{t−1}·R^basket_t. Its gap to the strategy's return over the
   * same window is the part selection and timing contributed beyond exposure.
   */
  timingMatchedReturn: number | null
  sharpeBasis: SharpeBasis | null
  maxDrawdown: number | null
  /** MIGRATION (Q-167, QV-2): null when no included member closed a trade (was 0). */
  winRate: number | null
  profitFactor: number
  avgTradeReturn: number
  totalTrades: number
  totalInstruments: number
  sectorReturns: Record<string, { totalReturn: number; annReturn: number; tickers: string[] }>
  instruments: BacktestResult[]
  initialCapital: number | null
  finalCapital: number | null
  alpha: number | null  // Portfolio return minus B&H return
  /** Equal-weight average buy-and-hold return across the included members, over the dated common window. */
  bnhAvg: number | null
  /** Q-167 F2: why the curve-derived figures are null; null when they were computed. */
  portfolioUnavailableReason: string | null
  /**
   * Tickers dropped from the portfolio aggregation because their equity curve is
   * too short to join the combine (≤ MIN_COMBINE_LEN points) —
   * typically recently-listed instruments that core.ts returned as a < 252-bar
   * STUB. Surfaced so callers can disclose them instead of the summary silently
   * collapsing to zeros. See aggregatePortfolio.
   */
  excludedTickers: string[]
  /**
   * Q-136: tickers that never opened a position because every BUY signal was
   * worth less than one whole unit at the per-position allocation (BTC at
   * $100,000 per instrument). Their flat curve is not a strategy result, so
   * they are excluded from every aggregate and disclosed here — a different
   * reason from `excludedTickers`, so a different list.
   */
  untradeableTickers: string[]
  /**
   * Q-167: members that could not be placed on the dated common calendar —
   * stale data or no usable dates. A third reason, so a third list, as with
   * `untradeableTickers`. Excluded from EVERY figure in this summary.
   */
  excludedMembers: ExcludedMember[]
  /** Q-167 F5: whether members were tested for stale data, and against what. */
  staleness: StalenessAssessment
  /** Q-167: null when the dated combine did not run (too few common dates). */
  annualisationBasis: AnnualisationBasis | null
  /** Q-167 R9: the window the figures cover and what set its end; null when the combine did not run. */
  portfolioWindow: PortfolioWindow | null
  /** Q-167: null when the combine did not run or a series was unusable. */
  exposure: PortfolioExposure | null
  /**
   * Q-167 (QV-2/EX-1): pooled engine-horizon base rate over the included
   * members (engineBaseRate.ts) — the null the strategy win rate is compared
   * with. Null (MISSING) when counts were not supplied for every included
   * member.
   */
  baseRateWinRate: number | null
  baseRateSample: EngineBaseRateCounts | null
  /**
   * Q-167: Wilson interval on the win rate, iid and adjusted for clustering of
   * entries in blocks of one holding period on the trading-day axis (Kish
   * DEFF; rho = mean pairwise correlation of the members' date-aligned daily
   * buy-and-hold returns, a PROXY for the correlation of trade outcomes).
   * Null with no trades.
   */
  winRateInterval: PortfolioWinRateInterval | null
}

export interface AggregateOptions {
  /**
   * Per-ticker engine-horizon base-rate counts (engineBaseRate). Pooled over
   * the included members only; absent ⇒ baseRateWinRate is null.
   */
  baseRateByTicker?: ReadonlyMap<string, EngineBaseRateCounts>
}

/**
 * Minimum equity-curve length for a result to participate in the portfolio
 * combine. Matches the `commonDates.length > MIN_COMBINE_LEN` window gate below.
 * core.ts emits a length-1 stub curve for < 252-bar instruments, so this also
 * filters those out — any real backtest (≥ 252 bars) yields ≫ 30 curve points.
 */
const MIN_COMBINE_LEN = 30

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A result whose marks can be placed on the calendar (Q-167). */
function isDated(r: BacktestResult): boolean {
  const d = r.equityDates
  if (!Array.isArray(d) || d.length !== r.equityCurve.length) return false
  if (!Array.isArray(r.positionValueCurve) || r.positionValueCurve.length !== r.equityCurve.length) return false
  if (typeof r.lastBarDate !== 'string' || !ISO_DAY.test(r.lastBarDate)) return false
  for (let k = 0; k < d.length; k++) {
    if (typeof d[k] !== 'string' || !ISO_DAY.test(d[k])) return false
    if (k > 0 && !(d[k] > d[k - 1])) return false
  }
  return d.length === 0 || r.lastBarDate >= d[d.length - 1]
}

const isWeekendDay = (d: string): boolean => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay()
  return wd === 0 || wd === 6
}

/**
 * Session calendar for counting "sessions behind" (staleness and window end):
 * the dates of the regular-weekday members (no weekend marks) plus their last
 * bars, or of all members when none trades weekdays only (Q-167 F5).
 */
function sessionCalendarOf(members: readonly BacktestResult[]): {
  dates: string[]
  kind: 'regular-weekday-members' | 'all-members'
} {
  const weekdayMembers = members.filter(r => !r.equityDates.some(isWeekendDay))
  const from = weekdayMembers.length > 0 ? weekdayMembers : members
  const set = new Set<string>()
  for (const r of from) {
    for (const d of r.equityDates) set.add(d)
    if (typeof r.lastBarDate === 'string') set.add(r.lastBarDate)
  }
  return { dates: [...set], kind: weekdayMembers.length > 0 ? 'regular-weekday-members' : 'all-members' }
}

/** Sessions d on the calendar with after < d <= upTo. */
const sessionsBetween = (calendar: readonly string[], after: string, upTo: string): number =>
  calendar.filter(d => d > after && d <= upTo).length

const elapsedDaysBetween = (a: string, b: string): number =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS

// Takes no capital argument: the summary's initial and final capital are read
// off the combined equity curves, which already start at whatever capital each
// instrument was run with. (Q-093 removed an `initialCapital` parameter that was
// accepted and ignored — a caller passing 1_000_000 got the curves' figure.)
export function aggregatePortfolio(results: BacktestResult[], options: AggregateOptions = {}): PortfolioSummary {
  // ── Exclude stub / short-history results before ANY aggregation ─────────────
  // The route's inclusion gate is only `rows.length >= 100`
  // (app/api/backtest/route.ts), but core.ts returns a length-1 STUB equityCurve
  // (`[initialCapital]`) for any instrument with < 252 bars. Such a stub cannot
  // join the combine — previously its length-1 curve dragged the window down to
  // 1 point and silently collapsed the ENTIRE portfolio summary to zeros. We
  // drop those results here and DISCLOSE them via `excludedTickers`.
  const longEnough = results.filter(r => r.equityCurve.length > MIN_COMBINE_LEN)
  const excludedTickers = results
    .filter(r => r.equityCurve.length <= MIN_COMBINE_LEN)
    .map(r => r.ticker)
  // Q-136 (MIGRATION NOTE, 2026-10-16). An instrument whose every BUY was
  // unaffordable contributed a flat $100,000 curve and a 0% return to the
  // equal-weight combine, as if "the strategy earned nothing on BTC".
  // Before/after on the committed fixtures: reviews/q133-backtest-engine-honesty-2026-10-16.md.
  const combinable = longEnough.filter(r => !isUntradeable(r))
  const untradeableTickers = longEnough.filter(isUntradeable).map(r => r.ticker)

  // ── Q-167 (QV-5/EX-4): place members on the calendar, refuse the stale ──────
  // MIGRATION NOTE (2026-12-03). The combine summed curves by ARRAY POSITION
  // from the end. On the committed fixtures that put CAT (data ending weeks
  // early) in the other members' final slots for its whole history, and put
  // every member still holding at the end one session off, because core.ts
  // adds a mark for the end-of-data close. Members are now combined on the
  // DATES of their marks, with no forward fill, and a stale member is
  // excluded and named instead of being shifted.
  //
  // Reference last date: the upper median of the dated members' last-bar dates,
  // used only with at least STALENESS_MIN_MEMBERS members. With three or more
  // it is not the maximum, so one member refreshed ahead of the rest cannot
  // make everyone else "stale", and not the minimum, so one stale member cannot
  // drag the reference back to itself. With two members the upper median IS
  // the maximum (Q-167 F5 corrected this comment, which claimed otherwise), so
  // staleness is not assessed and the fact is disclosed.
  const excludedMembers: ExcludedMember[] = []
  const dated: BacktestResult[] = []
  for (const r of combinable) {
    if (isDated(r)) dated.push(r)
    else excludedMembers.push({ ticker: r.ticker, reason: 'undated', lastBarDate: typeof r.lastBarDate === 'string' ? r.lastBarDate : null, sessionsBehind: null })
  }
  const included: BacktestResult[] = []
  let staleness: StalenessAssessment = {
    assessed: false,
    notAssessedReason: `fewer than ${STALENESS_MIN_MEMBERS} dated members (${dated.length}): a reference last date would be set by one member`,
    referenceLastDate: null,
    sessionCalendar: null,
    maxSessionsBehind: STALE_MEMBER_MAX_SESSIONS,
  }
  if (dated.length < STALENESS_MIN_MEMBERS) {
    included.push(...dated)
  } else {
    const lastDesc = dated.map(r => r.lastBarDate as string).sort().reverse()
    const referenceLastDate = lastDesc[Math.floor((lastDesc.length - 1) / 2)]
    const calendar = sessionCalendarOf(dated)
    staleness = {
      assessed: true,
      notAssessedReason: null,
      referenceLastDate,
      sessionCalendar: calendar.kind,
      maxSessionsBehind: STALE_MEMBER_MAX_SESSIONS,
    }
    for (const r of dated) {
      const last = r.lastBarDate as string
      const behind = sessionsBetween(calendar.dates, last, referenceLastDate)
      if (behind > STALE_MEMBER_MAX_SESSIONS) {
        excludedMembers.push({ ticker: r.ticker, reason: 'stale', lastBarDate: last, sessionsBehind: behind })
      } else {
        included.push(r)
      }
    }
  }
  // Disclosure order follows the input order, whatever the reason.
  const order = new Map(results.map((r, i) => [r.ticker, i]))
  excludedMembers.sort((a, b) => (order.get(a.ticker) ?? 0) - (order.get(b.ticker) ?? 0))

  // ── Trade statistics over the INCLUDED members only ──────────────────────────
  const allTrades = included.flatMap(r => r.closedTrades)
  // F-4 (2026-07-06): a "win" clears the round-trip transaction cost
  // (2 × 11 bps/side). Q-123/Q-124: one shared definition with core.ts
  // (netCashPnl), so aggregating a single result reproduces its own metrics.
  const cash = allTrades.map(t => netCashPnl(t))
  const winningTrades = allTrades.filter((_, i) => cash[i] > 0)
  // Q-167 (QV-2): no trades → null, not a measured-looking 0%.
  const winRate = allTrades.length > 0 ? winningTrades.length / allTrades.length : null
  const grossProfit = cash.reduce((s, v) => (v > 0 ? s + v : s), 0)
  const grossLoss = Math.abs(cash.reduce((s, v) => (v < 0 ? s + v : s), 0))
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0
  const avgTradeReturn = allTrades.length > 0 ? allTrades.reduce((s, t) => s + (t.pnlPct ?? 0), 0) / allTrades.length : 0

  // Sector aggregation
  const sectorMap: Record<string, { sumRet: number; sumAnn: number; tickers: string[]; count: number }> = {}
  for (const r of included) {
    if (!sectorMap[r.sector]) sectorMap[r.sector] = { sumRet: 0, sumAnn: 0, tickers: [], count: 0 }
    sectorMap[r.sector].sumRet += r.totalReturn
    sectorMap[r.sector].sumAnn += r.annualizedReturn
    sectorMap[r.sector].tickers.push(r.ticker)
    sectorMap[r.sector].count++
  }
  const sectorReturns: Record<string, { totalReturn: number; annReturn: number; tickers: string[] }> = {}
  for (const [sector, data] of Object.entries(sectorMap)) {
    sectorReturns[sector] = {
      totalReturn: data.sumRet / Math.max(data.count, 1),
      annReturn: data.sumAnn / Math.max(data.count, 1),
      tickers: data.tickers,
    }
  }

  // ── Dated common window: dates on which EVERY included member has a mark ────
  // Intersection, not union: a member without a mark on a date is not given
  // one (no forward fill). A crypto member is therefore sampled on the equity
  // members' dates, never summed weekend-against-weekday.
  let commonDates: string[] = []
  const indexOf: Map<string, number>[] = included.map(r => new Map(r.equityDates.map((d, k) => [d, k])))
  if (included.length > 0) {
    commonDates = included[0].equityDates.filter(d => indexOf.every(m => m.has(d)))
  }
  const idx = (m: number, k: number): number => indexOf[m].get(commonDates[k]) as number

  // Q-167 R7: the comparator starts at the first common date that is NO
  // member's seed date — the first signal-bar close. The seed mark is initial
  // capital before any session the strategy could act on (core.ts Q110-Q1: B&H
  // starts at the first signal bar); since F7 priced bnhCurve[0] at its own
  // date, starting there added the seed→first-bar move (+1.88% on average at
  // fd803af) to the comparator only. Q-143: the Sharpe pair is measured over
  // the same window, so both sides see the same intervals.
  const seedDates = new Set(included.map(r => r.equityDates[0]))
  let bnhStartK = -1
  for (let k = 0; k < commonDates.length; k++) {
    if (!seedDates.has(commonDates[k])) { bnhStartK = k; break }
  }

  let sharpeFields = NO_SHARPE
  let timingMatchedReturn: number | null = null
  let truePortfolioReturn = 0
  let truePortfolioAnnReturn = 0
  let combinedFinalEquity = 0
  let combinedInitialEquity = 0
  let portfolioMaxDdFromCurve = 0
  let portfolioMaxDdComputed = false
  let annualisationBasis: AnnualisationBasis | null = null
  let portfolioWindow: PortfolioWindow | null = null
  let exposure: PortfolioExposure | null = null
  let rho: number | null = null
  const K = commonDates.length

  if (K > MIN_COMBINE_LEN && included.length > 0) {
    const combinedEquity: number[] = new Array(K).fill(0)
    const combinedPosition: number[] = new Array(K).fill(0)
    for (let m = 0; m < included.length; m++) {
      const r = included[m]
      for (let k = 0; k < K; k++) {
        const j = idx(m, k)
        combinedEquity[k] += r.equityCurve[j]
        combinedPosition[k] += r.positionValueCurve[j]
      }
    }

    const initialCombined = combinedEquity[0]
    const finalCombined = combinedEquity[K - 1]
    combinedInitialEquity = initialCombined
    combinedFinalEquity = finalCombined
    truePortfolioReturn = initialCombined > 0 ? (finalCombined - initialCombined) / initialCombined : 0

    // Q-167 (EX-6) MIGRATION: was `(minLen - 1) / annDays` with annDays = 365
    // if ANY member traded 7 days a week, else 252 — so admitting one crypto
    // member re-annualised the whole equity book on a 365-bar year. Now
    // elapsed calendar time over the dated window, independent of membership.
    const elapsedDays = elapsedDaysBetween(commonDates[0], commonDates[K - 1])
    const years = elapsedDays / DAYS_PER_YEAR
    const periodsPerYear = years > 0 ? (K - 1) / years : 0
    truePortfolioAnnReturn = years > 0 ? ((1 + truePortfolioReturn) ** (1 / years) - 1) : 0
    if (years > 0) {
      annualisationBasis = {
        method: 'elapsed-calendar-days',
        startDate: commonDates[0],
        endDate: commonDates[K - 1],
        elapsedDays,
        years,
        periodsPerYear,
      }
    }

    let peak = combinedEquity[0]
    let maxDd = 0
    for (let i = 0; i < K; i++) {
      if (combinedEquity[i] > peak) peak = combinedEquity[i]
      if (peak > 0) {
        const dd = (peak - combinedEquity[i]) / peak
        if (dd > maxDd) maxDd = dd
      }
    }
    portfolioMaxDdFromCurve = maxDd
    portfolioMaxDdComputed = true

    // Q-167 U4 (EX-2): how much of that capital was ever at risk.
    const combinedProfile = exposureProfile(combinedEquity, combinedPosition)
    const byTicker: Record<string, number> = {}
    let memberProfilesOk = combinedProfile != null
    for (let m = 0; m < included.length && memberProfilesOk; m++) {
      const r = included[m]
      const eq: number[] = []
      const pv: number[] = []
      for (let k = 0; k < K; k++) {
        const j = idx(m, k)
        eq.push(r.equityCurve[j])
        pv.push(r.positionValueCurve[j])
      }
      const p = exposureProfile(eq, pv)
      if (p == null) memberProfilesOk = false
      else byTicker[r.ticker] = p.timeInMarket
    }
    if (combinedProfile != null && memberProfilesOk) {
      const tims = Object.values(byTicker)
      exposure = {
        avgGross: combinedProfile.avgGross,
        maxGross: combinedProfile.maxGross,
        anyPositionShare: combinedProfile.timeInMarket,
        timeInMarket: tims.reduce((a, b) => a + b, 0) / tims.length,
        timeInMarketByTicker: byTicker,
        avgDeployed: combinedProfile.avgDeployed,
        maxDeployed: combinedProfile.maxDeployed,
      }
    }

    // ── Q-143: excess Sharpe on invested capital, beside the basket ─────────
    // MIGRATION NOTE (2026-12-05). Was ((mean(r) − rf_d)/sd(r))·√q on the
    // combined daily returns, Sortino against rf_d: ~96% of the combined
    // capital is idle cash earning 0 in this ledger and was charged rf anyway
    // (−5.41 on the committed fixtures). Now D_t = r_t − W_{t−1}·rf_d with
    // W = ΣP/ΣE on the dated combine (Sharpe 1994), and the same construction
    // for the equal-weight basket of the included members with W = 1. rf is
    // not credited in the ledger. Lo's adjustment is applied only here, on the
    // DATED series — on the old array-aligned combine it would have "corrected"
    // an autocorrelation the misalignment itself created (EX-4).
    const basket: number[] = new Array(K).fill(0)
    let basketOk = bnhStartK >= 0 && bnhStartK < K - 1 &&
      included.every(r => r.bnhCurve != null && r.bnhCurve.length === r.equityCurve.length)
    for (let m = 0; m < included.length && basketOk; m++) {
      const curve = included[m].bnhCurve as number[]
      const base = curve[idx(m, bnhStartK)]
      if (!(base > 0)) { basketOk = false; break }
      for (let k = bnhStartK; k < K; k++) {
        const v = curve[idx(m, k)] / base
        if (!Number.isFinite(v)) { basketOk = false; break }
        basket[k] += v
      }
    }
    const rf = backtestRiskFreeRate() // Q-143 R1: the static constant, never a live FRED value
    const rfD = periodsPerYear > 0 ? rf.annual / periodsPerYear : NaN
    if (basketOk && periodsPerYear > 0 && exposure != null) {
      const eqW = combinedEquity.slice(bnhStartK)
      const pvW = combinedPosition.slice(bnhStartK)
      const bW = basket.slice(bnhStartK)
      sharpeFields = pairedSharpeFields(excessReturns(eqW, pvW, rfD), excessReturns(bW, bW, rfD), {
        periodsPerYear,
        rfAnnual: rf.annual,
        rfSource: rf.source,
        comparator: `equal-weight basket of the ${included.length} included instruments (equal dollars at the comparator start, held, dividends reinvested), fully invested, same dates`,
        windowStartDate: commonDates[bnhStartK],
        avgGrossExposure: exposure.avgGross,
      })
      let g = 1
      for (let k = 1; k < bW.length; k++) g *= 1 + (pvW[k - 1] / eqW[k - 1]) * (bW[k] / bW[k - 1] - 1)
      timingMatchedReturn = Number.isFinite(g) ? g - 1 : null
    }

    // ρ for the win-rate design effect: mean pairwise correlation of the
    // members' date-aligned daily buy-and-hold returns (the estimator
    // documented in lib/quant/effectiveSampleSize.ts). Underlying returns, not
    // strategy equity, which is cash — and so zero-return — most of the time.
    const series: number[][] = []
    for (let m = 0; m < included.length; m++) {
      const b = included[m].bnhCurve
      if (b == null || b.length !== included[m].equityCurve.length) continue
      const rets: number[] = []
      let ok = true
      for (let k = 1; k < K && ok; k++) {
        const prev = b[idx(m, k - 1)]
        const cur = b[idx(m, k)]
        if (!(prev > 0) || !Number.isFinite(cur)) ok = false
        else rets.push(cur / prev - 1)
      }
      if (ok) series.push(rets)
    }
    rho = meanPairwiseCorrelation(series)
  }

  // Q-167 F2: when the dated combine did not run, every curve-derived figure
  // is MISSING with a reason. It used to be 0 (and maxDrawdown the largest
  // per-instrument drawdown, a different quantity under the same label), which
  // rendered as "+0.00%" on any surface that checked only the member count.
  const portfolioUnavailableReason: string | null =
    included.length === 0
      ? 'no instrument could be included in the portfolio'
      : K <= MIN_COMBINE_LEN
        ? `the included instruments share only ${K} common dates (at least ${MIN_COMBINE_LEN + 1} are needed)`
        : annualisationBasis == null
          ? 'the common dates span no elapsed time'
          : null
  const combined = portfolioUnavailableReason == null
  const maxDrawdown = combined && portfolioMaxDdComputed ? portfolioMaxDdFromCurve : null

  // F-2: measure B&H over the SAME dated common window as the combine above.
  // Q-167: endpoints are looked up by DATE (they were read by array position
  // from the end, with the same one-session/stale-member offset as the
  // equity combine). Falls back to the per-instrument `bnhReturn` average
  // when aligned curves are unavailable (synthetic fixtures) or the combine
  // didn't run.
  //
  // Q-167 R7: from `bnhStartK` (above). When members share a window, bnhAvg is
  // the mean of their per-instrument `bnhReturn` (tested).
  let bnhAvgAligned: number | null = null
  if (K > MIN_COMBINE_LEN && included.length > 0 && bnhStartK >= 0 && bnhStartK < K - 1 &&
      included.every(r => r.bnhCurve != null && r.bnhCurve.length === r.equityCurve.length)) {
    let sum = 0
    let ok = true
    for (let m = 0; m < included.length; m++) {
      const curve = included[m].bnhCurve as number[]
      const start = curve[idx(m, bnhStartK)]
      const end = curve[idx(m, K - 1)]
      if (!(start > 0) || !Number.isFinite(end)) { ok = false; break }
      sum += (end - start) / start
    }
    if (ok) bnhAvgAligned = sum / included.length
  }
  const bnhAvg = !combined
    ? null
    : bnhAvgAligned ?? (included.reduce((s, r) => s + r.bnhReturn, 0) / included.length)
  const totalReturn = combined ? truePortfolioReturn : null
  const alpha = totalReturn != null && bnhAvg != null ? totalReturn - bnhAvg : null

  // Q-167 R9: which window the figures cover, and whether a lagging member
  // cut it short of the newest data — rendered on the strip.
  if (combined && annualisationBasis != null && bnhStartK >= 0) {
    const endDate = commonDates[K - 1]
    const newestLastBarDate = included.map(r => r.lastBarDate as string).sort()[included.length - 1]
    portfolioWindow = {
      startDate: commonDates[0],
      endDate,
      bnhStartDate: commonDates[bnhStartK],
      newestLastBarDate,
      endSessionsBehindNewest: sessionsBetween(sessionCalendarOf(included).dates, endDate, newestLastBarDate),
      endSetBy: included.filter(r => r.equityDates[r.equityDates.length - 1] === endDate).map(r => r.ticker),
    }
  }

  // ── Q-167 U3: the null the win rate is compared with, on the same members ──
  let baseRateWinRate: number | null = null
  let baseRateSample: EngineBaseRateCounts | null = null
  const counts = options.baseRateByTicker
  if (counts != null && included.length > 0 && included.every(r => counts.has(r.ticker))) {
    const pooled = poolEngineBaseRates(included.map(r => counts.get(r.ticker) as EngineBaseRateCounts))
    baseRateWinRate = pooled.winRate
    baseRateSample = { n: pooled.n, netWins: pooled.netWins, unpriced: pooled.unpriced }
  }

  // Q-167 F1: clusters are blocks of ONE HOLDING PERIOD (WIN_RATE_CLUSTER_BARS)
  // on the trading-day axis of the included members' marks — the axis and
  // block rule the benchmark uses (shared code, lib/quant/effectiveSampleSize).
  // Trade.date is the signal date, which is always a mark date. If a trade
  // date were ever missing from the axis, the adjusted interval is MISSING
  // (one cluster of n with unknown rho) rather than silently narrower.
  const ordinals = tradingDayOrdinals(included.flatMap(r => r.equityDates))
  const blocks = holdingPeriodBlockSizes(allTrades.map(t => t.date), ordinals, WIN_RATE_CLUSTER_BARS)
  const interval = clusteredWinRateInterval({
    wins: winningTrades.length,
    n: allTrades.length,
    clusterSizes: blocks.unmapped > 0 ? [allTrades.length] : blocks.sizes,
    rho: blocks.unmapped > 0 ? null : rho,
  })
  const winRateInterval: PortfolioWinRateInterval | null = interval == null ? null : {
    ...interval,
    clusterUnit: `holding-period-block-${WIN_RATE_CLUSTER_BARS}`,
    rhoEstimator: WIN_RATE_RHO_ESTIMATOR,
  }

  return {
    totalReturn,
    annualizedReturn: combined ? truePortfolioAnnReturn : null,
    ...(combined ? sharpeFields : NO_SHARPE),
    avgGrossExposure: combined ? exposure?.avgGross ?? null : null,
    timingMatchedReturn: combined ? timingMatchedReturn : null,
    maxDrawdown,
    winRate,
    profitFactor,
    avgTradeReturn,
    totalTrades: allTrades.length,
    totalInstruments: included.length,
    sectorReturns,
    instruments: results,
    initialCapital: combined ? combinedInitialEquity : null,
    finalCapital: combined ? combinedFinalEquity : null,
    alpha,
    bnhAvg,
    portfolioUnavailableReason,
    excludedTickers,
    untradeableTickers,
    excludedMembers,
    staleness,
    annualisationBasis,
    portfolioWindow,
    exposure: combined ? exposure : null,
    baseRateWinRate,
    baseRateSample,
    winRateInterval,
  }
}
