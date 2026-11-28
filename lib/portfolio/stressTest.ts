/**
 * Historical stress test scenarios for portfolio risk assessment.
 *
 * Replays portfolio through documented historical crises using
 * actual market returns. Returns portfolio P&L and drawdown metrics.
 *
 * Scenarios:
 *   - GFC 2008/2009 (peak: Oct 2007, trough: Mar 2009)
 *   - COVID-19 2020 crash (Feb 19 – Mar 23, 2020)
 *   - Rate Shock 2022 (Jan 2022 – Oct 2022)
 *   - Dot-com bust 2000-2002 (Mar 2000 – Oct 2002)
 *   - 2018 Q4 selloff (Sep – Dec 2018)
 *
 * FAIL-CLOSED CONTRACT (Q-163). A scenario the data cannot replay is
 * `status: 'NOT_COMPUTABLE'` with every loss figure null — never a 0.00%
 * loss. An account whose equity reaches zero is `status: 'RUIN'` with the
 * date, and the replay stops there — it never compounds through ruin.
 * Positions are joined by DATE, not by array position; dates must be ISO
 * `YYYY-MM-DD` calendar dates, because they are compared as text. The platform's
 * held price data starts 2021-08-18, so today only rateShock2022 can be
 * replayed from it; the other four are NOT_COMPUTABLE on that data.
 */

export type ScenarioId = 'gfc2008' | 'covid2020' | 'rateShock2022' | 'dotcom2000' | 'selloff2018'

export interface StressScenario {
  id: ScenarioId
  name: string
  startDate: string  // YYYY-MM-DD
  endDate: string
  description: string
  /**
   * SPY drawdown during this period (reference). Hand-typed and unsourced
   * (Q-161 RP-8) — not measured from any data this platform holds.
   */
  spyDrawdown: number
}

export const STRESS_SCENARIOS: StressScenario[] = [
  {
    id: 'gfc2008',
    name: 'GFC 2008/2009',
    startDate: '2007-10-01',
    endDate: '2009-03-31',
    description: 'Global Financial Crisis — SPY -56% peak to trough',
    spyDrawdown: -0.565,
  },
  {
    id: 'covid2020',
    name: 'COVID-19 Crash 2020',
    startDate: '2020-02-19',
    endDate: '2020-03-23',
    description: 'Fastest 30%+ drawdown in market history — 33 calendar days (24 trading sessions) peak to trough',
    spyDrawdown: -0.339,
  },
  {
    id: 'rateShock2022',
    name: 'Rate Shock 2022',
    startDate: '2022-01-01',
    endDate: '2022-10-12',
    description: 'Fed rate hike cycle — S&P -27% YTD, NASDAQ -36%',
    spyDrawdown: -0.274,
  },
  {
    id: 'dotcom2000',
    name: 'Dot-com Bust 2000-2002',
    startDate: '2000-03-24',
    endDate: '2002-10-09',
    description: 'Tech bubble burst — NASDAQ -78%, S&P -49%',
    spyDrawdown: -0.491,
  },
  {
    id: 'selloff2018',
    name: 'Q4 2018 Selloff',
    startDate: '2018-09-20',
    endDate: '2018-12-24',
    description: 'Fed tightening + trade war fears — S&P -20%',
    spyDrawdown: -0.196,
  },
]

/** Outcome of a stress replay. */
export type StressStatus = 'COMPUTED' | 'PARTIAL' | 'RUIN' | 'NOT_COMPUTABLE'

/**
 * Minimum share of GROSS weight (Σ|wᵢ|) that must have data in the window.
 * Policy, not a published standard: up to 5% of the book may be unobserved,
 * held at a 0% return (as cash) and flagged PARTIAL; beyond that the replay
 * describes a different portfolio and is refused.
 */
export const MIN_WEIGHT_COVERAGE = 0.95

/**
 * Minimum share of the window's weekdays present, as weekdays, in the
 * date-joined series. Policy, not a published standard: NYSE holidays
 * (~9–10 a year) leave a fully covered window at ~0.96 of weekdays, and one
 * holiday in a ten-day window at exactly 0.90; a window missing more than
 * that has lost part of the crisis it claims to replay. Weekend rows do not
 * count toward it (they cannot stand in for missing weekdays).
 */
export const MIN_WINDOW_COVERAGE = 0.9

/**
 * Tolerance on |net − 1| and |gross − 1| before the exposure warning fires.
 * Policy: wide enough to ignore float rounding in weights that were meant to
 * sum to 1, narrow enough that a 0.01% exposure error is reported.
 */
export const WEIGHT_SUM_TOLERANCE = 1e-6

/** A simple return cannot be below −100%: a long position loses at most its value. */
const MIN_SIMPLE_RETURN = -1

/** Max dropped dates listed by name in a warning (the rest are counted). */
const MAX_LISTED_DATES = 5

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** True for an ISO `YYYY-MM-DD` string naming a real calendar date. */
function isIsoCalendarDate(d: unknown): d is string {
  if (typeof d !== 'string' || !ISO_DATE.test(d)) return false
  const t = new Date(`${d}T00:00:00Z`)
  // V8 rolls 2020-02-30 over to 2020-03-01, so round-trip, not just parse.
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
}

/** Monday–Friday, UTC. Assumes an ISO calendar date. */
function isWeekday(d: string): boolean {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
  return dow !== 0 && dow !== 6
}

export interface StressPosition {
  ticker: string
  /** The underlying's cumulative return on the replayed dates. */
  return: number
  /** wᵢ·Rᵢ — what the position did to the book; the ranking key. */
  contribution: number
}

export interface StressTestResult {
  scenario: StressScenario
  /**
   * COMPUTED — every position observed on every joined date.
   * PARTIAL — computed, but a position was unobserved (held at 0%) or dates
   *           were dropped by the date join; `warnings` says which.
   * RUIN — equity reached ≤ 0 on `ruinDate`; the replay stopped there.
   * NOT_COMPUTABLE — below a coverage gate or bad data; figures are null.
   */
  status: StressStatus
  /** Why the status is NOT_COMPUTABLE or RUIN; null otherwise. */
  reason: string | null
  /** The date equity first reached ≤ 0; null unless status is RUIN. */
  ruinDate: string | null
  /**
   * Portfolio return during the stress period; null when NOT_COMPUTABLE.
   * Under RUIN it is the return through the ruin date, ≤ −1: below −1 when a
   * leveraged or short book loses more than its capital.
   */
  portfolioReturn: number | null
  /**
   * Max drawdown during the stress period (≥ 1 under RUIN, above 1 when equity
   * ends below zero); null when NOT_COMPUTABLE.
   */
  maxDrawdown: number | null
  /** Days to recovery (from trough to new high), or null if not recovered */
  recoveryDays: number | null
  /** Per-ticker returns on the replayed dates; null for an unobserved ticker. */
  tickerReturns: Record<string, number | null>
  /**
   * Worst / best observed position, ranked by contribution wᵢ·Rᵢ — a
   * first-order attribution: under the daily-rebalanced replay the
   * contributions need not sum exactly to the portfolio return.
   */
  worstTicker: StressPosition | null
  bestTicker: StressPosition | null
  /**
   * Positive dollar loss at the END of the window (portfolioValue × the
   * negative part of portfolioReturn) — not the loss at peak drawdown.
   * Under RUIN, the loss through the ruin date (≥ the whole portfolio value).
   * Null when NOT_COMPUTABLE.
   */
  estimatedLoss: number | null
  /** What the figures rest on; coverage ratios are null when undefined. */
  coverage: { observations: number; weightCoverage: number | null; windowCoverage: number | null }
  /**
   * Non-fatal data-quality issues encountered during the run. UI should
   * surface this when set, instead of treating result as fully reliable.
   * Empty array == no issues. Phase 13 S2 anti-fail-open contract.
   */
  warnings: string[]
}

/** Count of Monday–Friday dates in [startDate, endDate], UTC, inclusive. */
function weekdaysBetween(startDate: string, endDate: string): number {
  const cur = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)
  let n = 0
  while (cur <= end) {
    const dow = cur.getUTCDay()
    if (dow !== 0 && dow !== 6) n++
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return n
}

const pctText = (x: number) => `${(x * 100).toFixed(2)}%`

/**
 * Run a stress test on a portfolio by replaying its constant weights through
 * the scenario window: rₚ(d) = Σᵢ wᵢ·rᵢ(d) on each date d, compounded. Shorts
 * (wᵢ < 0) contribute wᵢ·rᵢ like any other position. If equity reaches ≤ 0
 * the replay stops and the result is RUIN on that date.
 *
 * Positions are joined on DATE: only dates on which every observed position
 * has a return are used (an inner join), and any date dropped that way is
 * named in a warning. Row order in the input does not matter.
 *
 * Refused (NOT_COMPUTABLE, figures null) when: there are no positions; the
 * portfolio value is not finite and positive; a weight or return is
 * non-finite; a held ticker's series has a date that is not an ISO
 * `YYYY-MM-DD` calendar date (dates are compared as text, so a variant such
 * as `2020-03-23T00:00:00Z` would otherwise be silently dropped from the
 * window or slip past the duplicate check); a date repeats; a simple return
 * is below −100%; observed gross weight is below MIN_WEIGHT_COVERAGE; or
 * the joined WEEKDAYS cover less than MIN_WINDOW_COVERAGE of the window's.
 *
 * @param weights          Current portfolio weights (ticker → fraction)
 * @param historicalReturns  Historical daily simple returns per ticker
 * @param portfolioValue   Current portfolio value in $
 * @param scenario         Stress scenario to test
 */
export function runStressTest(
  weights: Record<string, number>,
  historicalReturns: Record<string, { date: string; return: number }[]>,
  portfolioValue: number,
  scenario: StressScenario,
): StressTestResult {
  const { startDate, endDate } = scenario
  const warnings: string[] = []
  const tickers = Object.keys(weights).filter(t => weights[t] !== 0)

  const refuse = (
    reason: string,
    coverage: StressTestResult['coverage'] = { observations: 0, weightCoverage: null, windowCoverage: null },
  ): StressTestResult => {
    warnings.push(reason)
    const tickerReturns: Record<string, number | null> = {}
    for (const t of tickers) tickerReturns[t] = null
    return {
      scenario, status: 'NOT_COMPUTABLE', reason, ruinDate: null,
      portfolioReturn: null, maxDrawdown: null, recoveryDays: null,
      tickerReturns, worstTicker: null, bestTicker: null, estimatedLoss: null,
      coverage, warnings,
    }
  }

  if (!isIsoCalendarDate(startDate) || !isIsoCalendarDate(endDate) || startDate > endDate) {
    return refuse(`Scenario ${scenario.id} window ${startDate} to ${endDate} is not a valid ISO date range.`)
  }
  if (!Number.isFinite(portfolioValue) || portfolioValue <= 0) {
    return refuse(`Portfolio value ${portfolioValue} is not a finite positive amount.`)
  }
  if (tickers.length === 0) return refuse(`No positions — nothing to replay in the ${scenario.id} window.`)
  const nonFinite = tickers.filter(t => !Number.isFinite(weights[t]))
  if (nonFinite.length > 0) return refuse(`Non-finite weight for ${nonFinite.join(', ')}.`)

  // Phase 13 S2 weight validation, restated for long/short books: report
  // net AND gross exposure. The replay uses the weights as given.
  const net = tickers.reduce((s, t) => s + weights[t], 0)
  const gross = tickers.reduce((s, t) => s + Math.abs(weights[t]), 0)
  if (Math.abs(net - 1) > WEIGHT_SUM_TOLERANCE || Math.abs(gross - 1) > WEIGHT_SUM_TOLERANCE) {
    warnings.push(
      `Portfolio weights sum to ${net.toFixed(4)} (net exposure), gross exposure ${gross.toFixed(4)} — ` +
      `not a fully invested long-only book (net = gross = 1). The replay applies the weights as given, ` +
      `without renormalising.`,
    )
  }

  // Per-ticker returns in the window, keyed by date. Every row's date is
  // validated, in or out of the window: a malformed date cannot be placed.
  const byDate: Record<string, Map<string, number>> = {}
  for (const t of tickers) {
    const m = new Map<string, number>()
    for (const d of historicalReturns[t] ?? []) {
      if (!isIsoCalendarDate(d.date)) {
        return refuse(
          `${t}: date ${JSON.stringify(d.date)} is not an ISO YYYY-MM-DD calendar date; dates are compared ` +
          `as text, so a variant format would be silently dropped from the window or duplicated.`,
        )
      }
      if (d.date < startDate || d.date > endDate) continue
      if (!Number.isFinite(d.return)) return refuse(`Non-finite return for ${t} on ${d.date}.`)
      if (d.return < MIN_SIMPLE_RETURN) {
        return refuse(
          `${t} return ${d.return} on ${d.date} is below −100%, which no simple return can be ` +
          `(were log returns passed?).`,
        )
      }
      if (m.has(d.date)) return refuse(`Duplicate date ${d.date} in ${t}'s return series.`)
      m.set(d.date, d.return)
    }
    byDate[t] = m
  }

  const observed = tickers.filter(t => byDate[t].size > 0)
  const missing = tickers.filter(t => byDate[t].size === 0)
  const missingGross = missing.reduce((s, t) => s + Math.abs(weights[t]), 0)
  const weightCoverage = (gross - missingGross) / gross
  const expectedDays = weekdaysBetween(startDate, endDate)

  if (missing.length > 0) {
    const what =
      `No data in the ${scenario.id} window for ${missing.length} ticker(s): ${missing.join(', ')} ` +
      `(${pctText(missingGross / gross)} of gross weight).`
    if (weightCoverage < MIN_WEIGHT_COVERAGE) {
      return refuse(
        `${what} Observed weight coverage ${pctText(weightCoverage)} is below the ` +
        `${pctText(MIN_WEIGHT_COVERAGE)} minimum; not computed.`,
        { observations: 0, weightCoverage, windowCoverage: null },
      )
    }
    warnings.push(
      `${what} They contribute a 0% return (held as cash) on every date, so the result omits their risk.`,
    )
  }

  // Inner join on date across observed tickers.
  const union = new Set<string>()
  for (const t of observed) for (const d of byDate[t].keys()) union.add(d)
  const joined = [...union].filter(d => observed.every(t => byDate[t].has(d))).sort()
  const dropped = [...union].filter(d => !observed.every(t => byDate[t].has(d))).sort()
  const joinedWeekdays = joined.filter(isWeekday).length
  const weekendDates = joined.length - joinedWeekdays
  const windowCoverage = expectedDays > 0 ? joinedWeekdays / expectedDays : 0
  const coverage = { observations: joined.length, weightCoverage, windowCoverage }

  if (dropped.length > 0) {
    const listed = dropped.slice(0, MAX_LISTED_DATES).map(d => {
      const lacking = observed.filter(t => !byDate[t].has(d))
      return `${d} (missing: ${lacking.join(', ')})`
    })
    const more = dropped.length > MAX_LISTED_DATES ? `, and ${dropped.length - MAX_LISTED_DATES} more` : ''
    warnings.push(
      `${dropped.length} date(s) in the ${scenario.id} window lack data for some tickers and were ` +
      `dropped from the date-joined series for every ticker: ${listed.join('; ')}${more}.`,
    )
  }
  if (weekendDates > 0) {
    warnings.push(
      `${weekendDates} weekend date(s) in the ${scenario.id} window carry returns and are included in ` +
      `the replay; window coverage counts weekdays only.`,
    )
  }

  // Unique validated dates inside the window cannot exceed its weekdays; a
  // ratio above 1 means the coverage arithmetic itself is broken.
  if (windowCoverage > 1) {
    return refuse(`Window coverage ${windowCoverage} exceeds 1 — a data or calendar error; not computed.`, coverage)
  }
  if (windowCoverage < MIN_WINDOW_COVERAGE) {
    return refuse(
      `Date-joined data covers ${joinedWeekdays} of ${expectedDays} weekdays in the ${scenario.id} window ` +
      `(${startDate} to ${endDate}), ${pctText(windowCoverage)}, below the ${pctText(MIN_WINDOW_COVERAGE)} minimum; not computed.`,
      coverage,
    )
  }

  // Portfolio daily returns on the joined dates; unobserved tickers add 0.
  // Stops at the first date equity reaches ≤ 0.
  let equity = 1.0
  let peakEquity = 1.0
  let maxDd = 0
  let ruinDate: string | null = null
  let ruinDayReturn = 0
  let used = joined
  for (let k = 0; k < joined.length; k++) {
    const d = joined[k]
    let r = 0
    for (const t of observed) r += weights[t] * (byDate[t].get(d) as number)
    equity *= (1 + r)
    if (equity > peakEquity) peakEquity = equity
    const dd = (peakEquity - equity) / peakEquity
    if (dd > maxDd) maxDd = dd
    if (equity <= 0) {
      // The ruin day's drawdown is recorded above before stopping: a levered
      // or short book can end below zero (drawdown > 1), and that loss is
      // computable — it is reported, not floored at −100%.
      ruinDate = d
      ruinDayReturn = r
      used = joined.slice(0, k + 1)
      break
    }
  }

  // Per-ticker cumulative returns on the same replayed dates.
  const tickerReturns: Record<string, number | null> = {}
  for (const t of tickers) {
    if (byDate[t].size === 0) { tickerReturns[t] = null; continue }
    let cum = 1.0
    for (const d of used) cum *= (1 + (byDate[t].get(d) as number))
    tickerReturns[t] = cum - 1
  }

  // Worst / best among OBSERVED tickers only, by contribution wᵢ·Rᵢ — an
  // unobserved ticker is not a 0% "defensive" holding, and a short on a
  // rallying name is a loser however well the name did.
  const positions: StressPosition[] = observed.map(t => ({
    ticker: t, return: tickerReturns[t] as number, contribution: weights[t] * (tickerReturns[t] as number),
  }))
  const worstTicker = positions.length > 0
    ? positions.reduce((min, cur) => cur.contribution < min.contribution ? cur : min) : null
  const bestTicker = positions.length > 0
    ? positions.reduce((max, cur) => cur.contribution > max.contribution ? cur : max) : null

  if (ruinDate !== null) {
    // Figures are the loss THROUGH the ruin date, from the replay's own
    // arithmetic: equity − 1 can be below −1 for a leveraged or short book.
    // Nothing after ruin is compounded.
    const ruinReturn = equity - 1
    return {
      scenario,
      status: 'RUIN',
      reason:
        `Equity reached ≤ 0 on ${ruinDate} (portfolio return that day ${pctText(ruinDayReturn)}): the account ` +
        `is wiped out, with a loss through that date of ${pctText(ruinReturn)} of capital — a leveraged or ` +
        `short book can lose more than its capital. The replay stops at ruin.`,
      ruinDate,
      portfolioReturn: ruinReturn,
      maxDrawdown: maxDd,
      recoveryDays: null,
      tickerReturns,
      worstTicker,
      bestTicker,
      estimatedLoss: portfolioValue * -ruinReturn,
      coverage,
      warnings,
    }
  }

  const portfolioReturn = equity - 1
  const estimatedLoss = Math.abs(portfolioValue * Math.min(0, portfolioReturn))

  return {
    scenario,
    status: missing.length > 0 || dropped.length > 0 ? 'PARTIAL' : 'COMPUTED',
    reason: null,
    ruinDate: null,
    portfolioReturn,
    maxDrawdown: maxDd,
    recoveryDays: null, // Would need post-scenario data to compute
    tickerReturns,
    worstTicker,
    bestTicker,
    estimatedLoss,
    coverage,
    warnings,
  }
}

/**
 * Run all stress scenarios and return summary table.
 */
export function runAllStressTests(
  weights: Record<string, number>,
  historicalReturns: Record<string, { date: string; return: number }[]>,
  portfolioValue: number,
): StressTestResult[] {
  return STRESS_SCENARIOS.map(s => runStressTest(weights, historicalReturns, portfolioValue, s))
}

/**
 * Format stress test results for display.
 */
export function formatStressResults(results: StressTestResult[]): string {
  const header = 'Scenario                 | Port Return | Max DD  | vs SPY  | Worst Ticker'
  const divider = '-'.repeat(80)
  const rows = results.map(r => {
    // A refused figure renders as '—', never as 0.0%; a non-COMPUTED row
    // carries its status so a partial or refused replay cannot pass as whole.
    const pr = r.portfolioReturn === null ? '—' : (r.portfolioReturn * 100).toFixed(1) + '%'
    const dd = r.maxDrawdown === null ? '—' : (r.maxDrawdown * 100).toFixed(1) + '%'
    const spy = (r.scenario.spyDrawdown * 100).toFixed(1) + '%'
    const worst = r.worstTicker ? `${r.worstTicker.ticker} (${(r.worstTicker.return * 100).toFixed(1)}%)` : 'N/A'
    const flag = r.status === 'COMPUTED' ? '' : `  [${r.status}]`
    return `${r.scenario.name.padEnd(25)}| ${pr.padEnd(12)}| ${dd.padEnd(8)}| ${spy.padEnd(8)}| ${worst}${flag}`
  })
  return [header, divider, ...rows].join('\n')
}
