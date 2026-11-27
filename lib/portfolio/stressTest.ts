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
 * loss. Positions are joined by DATE, not by array position. The platform's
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
    description: 'Fastest 30%+ drawdown in market history — 33 trading days',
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
export type StressStatus = 'COMPUTED' | 'PARTIAL' | 'NOT_COMPUTABLE'

/**
 * Minimum share of GROSS weight (Σ|wᵢ|) that must have data in the window.
 * Policy, not a published standard: up to 5% of the book may be unobserved,
 * held at a 0% return (as cash) and flagged PARTIAL; beyond that the replay
 * describes a different portfolio and is refused.
 */
export const MIN_WEIGHT_COVERAGE = 0.95

/**
 * Minimum share of the window's weekdays present in the date-joined series.
 * Policy, not a published standard: NYSE holidays (~9–10 a year) leave a
 * fully covered window at ~0.96 of weekdays, and one holiday in a ten-day
 * window at exactly 0.90; a window missing more than that has lost part of
 * the crisis it claims to replay.
 */
export const MIN_WINDOW_COVERAGE = 0.9

/** Max dropped dates listed by name in a warning (the rest are counted). */
const MAX_LISTED_DATES = 5

export interface StressTestResult {
  scenario: StressScenario
  /**
   * COMPUTED — every position observed on every joined date.
   * PARTIAL — computed, but a position was unobserved (held at 0%) or dates
   *           were dropped by the date join; `warnings` says which.
   * NOT_COMPUTABLE — below a coverage gate or bad data; figures are null.
   */
  status: StressStatus
  /** Why the status is NOT_COMPUTABLE; null otherwise. */
  reason: string | null
  /** Portfolio return during the stress period; null when NOT_COMPUTABLE. */
  portfolioReturn: number | null
  /** Max drawdown during the stress period; null when NOT_COMPUTABLE. */
  maxDrawdown: number | null
  /** Days to recovery (from trough to new high), or null if not recovered */
  recoveryDays: number | null
  /** Per-ticker returns on the joined dates; null for an unobserved ticker. */
  tickerReturns: Record<string, number | null>
  /** Worst observed position during stress */
  worstTicker: { ticker: string; return: number } | null
  /** Best observed position during stress (defensive) */
  bestTicker: { ticker: string; return: number } | null
  /**
   * Positive dollar loss at the END of the window (portfolioValue × the
   * negative part of portfolioReturn) — not the loss at peak drawdown.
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
 * (wᵢ < 0) contribute wᵢ·rᵢ like any other position.
 *
 * Positions are joined on DATE: only dates on which every observed position
 * has a return are used (an inner join), and any date dropped that way is
 * named in a warning. Row order in the input does not matter.
 *
 * Refused (NOT_COMPUTABLE, figures null) when: there are no positions; a
 * weight or return is non-finite or a date repeats; observed gross weight is
 * below MIN_WEIGHT_COVERAGE; or the joined dates cover less than
 * MIN_WINDOW_COVERAGE of the window's weekdays.
 *
 * @param weights          Current portfolio weights (ticker → fraction)
 * @param historicalReturns  Historical daily returns per ticker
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
      scenario, status: 'NOT_COMPUTABLE', reason,
      portfolioReturn: null, maxDrawdown: null, recoveryDays: null,
      tickerReturns, worstTicker: null, bestTicker: null, estimatedLoss: null,
      coverage, warnings,
    }
  }

  if (tickers.length === 0) return refuse(`No positions — nothing to replay in the ${scenario.id} window.`)
  const nonFinite = tickers.filter(t => !Number.isFinite(weights[t]))
  if (nonFinite.length > 0) return refuse(`Non-finite weight for ${nonFinite.join(', ')}.`)

  // Phase 13 S2 — weight-sum validation. The replay uses the weights as
  // given; it does not renormalise them.
  const weightSum = tickers.reduce((s, t) => s + weights[t], 0)
  if (Math.abs(weightSum - 1) > 1e-6) {
    warnings.push(
      `Portfolio weights sum to ${weightSum.toFixed(4)} not 1.0 — ` +
      `stress return will be scaled by ${weightSum.toFixed(4)} relative to a normalized portfolio.`,
    )
  }

  // Per-ticker returns in the window, keyed by date.
  const byDate: Record<string, Map<string, number>> = {}
  for (const t of tickers) {
    const m = new Map<string, number>()
    for (const d of historicalReturns[t] ?? []) {
      if (d.date < startDate || d.date > endDate) continue
      if (!Number.isFinite(d.return)) return refuse(`Non-finite return for ${t} on ${d.date}.`)
      if (m.has(d.date)) return refuse(`Duplicate date ${d.date} in ${t}'s return series.`)
      m.set(d.date, d.return)
    }
    byDate[t] = m
  }

  const observed = tickers.filter(t => byDate[t].size > 0)
  const missing = tickers.filter(t => byDate[t].size === 0)
  const gross = tickers.reduce((s, t) => s + Math.abs(weights[t]), 0)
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
  const windowCoverage = expectedDays > 0 ? joined.length / expectedDays : 0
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

  if (windowCoverage < MIN_WINDOW_COVERAGE) {
    return refuse(
      `Date-joined data covers ${joined.length} of ${expectedDays} weekdays in the ${scenario.id} window ` +
      `(${startDate} to ${endDate}), ${pctText(windowCoverage)}, below the ${pctText(MIN_WINDOW_COVERAGE)} minimum; not computed.`,
      coverage,
    )
  }

  // Portfolio daily returns on the joined dates; unobserved tickers add 0.
  let equity = 1.0
  let peakEquity = 1.0
  let maxDd = 0
  for (const d of joined) {
    let r = 0
    for (const t of observed) r += weights[t] * (byDate[t].get(d) as number)
    equity *= (1 + r)
    if (equity > peakEquity) peakEquity = equity
    const dd = (peakEquity - equity) / peakEquity
    if (dd > maxDd) maxDd = dd
  }
  const portfolioReturn = equity - 1

  // Per-ticker cumulative returns on the same joined dates.
  const tickerReturns: Record<string, number | null> = {}
  for (const t of tickers) {
    if (byDate[t].size === 0) { tickerReturns[t] = null; continue }
    let cum = 1.0
    for (const d of joined) cum *= (1 + (byDate[t].get(d) as number))
    tickerReturns[t] = cum - 1
  }

  // Worst / best among OBSERVED tickers only — an unobserved one is not a
  // 0% "defensive" holding.
  const measured = Object.entries(tickerReturns).filter((e): e is [string, number] => e[1] !== null)
  const worstEntry = measured.length > 0 ? measured.reduce((min, cur) => cur[1] < min[1] ? cur : min) : null
  const bestEntry = measured.length > 0 ? measured.reduce((max, cur) => cur[1] > max[1] ? cur : max) : null

  const estimatedLoss = Math.abs(portfolioValue * Math.min(0, portfolioReturn))

  return {
    scenario,
    status: missing.length > 0 || dropped.length > 0 ? 'PARTIAL' : 'COMPUTED',
    reason: null,
    portfolioReturn,
    maxDrawdown: maxDd,
    recoveryDays: null, // Would need post-scenario data to compute
    tickerReturns,
    worstTicker: worstEntry ? { ticker: worstEntry[0], return: worstEntry[1] } : null,
    bestTicker: bestEntry ? { ticker: bestEntry[0], return: bestEntry[1] } : null,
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
