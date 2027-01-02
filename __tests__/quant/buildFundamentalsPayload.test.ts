/**
 * Q-051 final item (2026-07-17) — fixture suite for the 457-line
 * buildFundamentalsPayload assembler so it can leave coverage.exclude.
 *
 * Three fixtures: RICH (every Yahoo module present → full payload), MINIMAL
 * (empty quoteSummary + short history → fail-closed nulls, no throw), and
 * BRANCHES (FCF fallback via OCF−|capex|, short-term-debt name variants,
 * forward-heuristic PE fallback chain).
 */
import { beforeEach, describe, it, expect } from 'vitest'
import {
  buildFundamentalsPayload, dcfApplicability, scenarioRates, scenarioOrderNote, MIN_RATE_SPREAD,
  type FundamentalsQuery,
} from '@/lib/quant/buildFundamentalsPayload'
import type { OhlcBar } from '@/lib/quant/technicals'

const Q: FundamentalsQuery = {
  wacc: 0.09,
  terminalGrowth: 0.025,
  gBear: 0.02,
  gBase: 0.06,
  gBull: 0.1,
}

/** Deterministic daily series with mild noise; ISO dates from 2024-01-01. */
function series(bars: number, rate = 0.0015) {
  const closes: number[] = []
  const dates: string[] = []
  const ohlc: OhlcBar[] = []
  let level = 100
  const d0 = Date.UTC(2024, 0, 1)
  for (let i = 0; i < bars; i++) {
    if (i > 0) level *= 1 + rate + Math.sin(i * 0.7) * 0.004
    const open = i === 0 ? level : closes[i - 1]
    closes.push(level)
    dates.push(new Date(d0 + i * 86400_000).toISOString().slice(0, 10))
    ohlc.push({ open, high: Math.max(open, level) + 0.4, low: Math.min(open, level) - 0.4, close: level })
  }
  return { closes, dates, ohlc }
}

/** Q-238: both P/Es come from the quote. */
const QUOTE_ROW = { quoteType: 'EQUITY', marketCap: 1e11, sharesOutstanding: 4e8, impliedSharesOutstanding: 1e9, trailingPE: 25, forwardPE: 20 }

const richQuoteSummary = {
  summaryProfile: {
    longName: 'Acme Corp',
    sector: 'Technology',
    industry: 'Software',
    longBusinessSummary: 'Makes anvils and SaaS.',
    fullTimeEmployees: 12_345,
    website: 'https://acme.example',
  },
  financialData: {
    currentPrice: 150,
    freeCashflow: 8_000_000_000,
    targetMeanPrice: 180,
    targetHighPrice: 220,
    targetLowPrice: 120,
    recommendationMean: 2.1,
    numberOfAnalystOpinions: 30,
    totalCash: 30_900_000_000, // 1.03e9 shares at 30 each: a count of its own, three percent off
    totalCashPerShare: 30,
    debtToEquity: 55,
    currentRatio: 1.4,
    quickRatio: 1.1,
    returnOnEquity: 0.32,
    profitMargins: 0.25,
    operatingMargins: 0.3,
    ebitdaMargins: 0.35,
    revenueGrowth: 0.12,
    earningsGrowth: 0.15,
  },
  defaultKeyStatistics: {
    sharesOutstanding: 400_000_000, // the quoted class only
    impliedSharesOutstanding: 1_000_000_000,
    forwardEps: 8,
    forwardPE: 21,
    pegRatio: 1.8,
    priceToBook: 10,
    beta: 1.1,
    enterpriseValue: 200_000_000_000,
    bookValue: 15,
  },
  cashflowStatementHistory: {
    cashflowStatements: [
      { freeCashflow: 7_500_000_000 },
    ],
  },
}

describe('buildFundamentalsPayload — RICH fixture (full payload)', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  let payload: ReturnType<typeof buildFundamentalsPayload>
  beforeEach(() => { payload = buildFundamentalsPayload(
    'ACME', richQuoteSummary, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, { running: false, endsWithNewYork: true },
    QUOTE_ROW,
  ) })

  it('assembles narrative / market / health from the Yahoo modules', () => {
    expect(payload.symbol).toBe('ACME')
    expect(payload.narrative).toMatchObject({
      name: 'Acme Corp', sector: 'Technology', industry: 'Software', employees: 12_345,
    })
    expect(payload.market).toMatchObject({
      trailingPE: 25, forwardPE: 20, peg: 1.8, beta: 1.1, targetMeanPrice: 180,
    })
    expect(payload.health).toMatchObject({
      // MIGRATION NOTE (Q-175, 2026-12-06): was 55, Yahoo's percent passed through raw.
      // The payload now carries a ratio (55 / YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE).
      debtToEquity: 0.55, returnOnEquity: 0.32, profitMargin: 0.25, revenueGrowth: 0.12,
    })
  })

  // Q-273: it used the count of the quoted class, so the value per share of Zillow's class A was 5.4 times too high.
  it('spreads the value of the company over the shares of all classes', () => {
    const { inputs, scenarios } = payload.dcf
    expect(inputs.shares).toBe(1_000_000_000)
    expect(scenarios.base!.valuePerShare * 1_000_000_000).toBeCloseTo(scenarios.base!.enterpriseValue, 0)
  })

  // Yahoo counts the single shares of a Brazilian unit of five, and a third too many for one class of Fox.
  it.each([
    ['the quoted class is all there is', { sharesOutstanding: 1e9 }, {}, 1e9],
    ['cash per share gives the same count', { sharesOutstanding: 4e8 }, { totalCash: 30e9, totalCashPerShare: 30 }, 1e9],
    ['a quarter of buybacks lies between', { sharesOutstanding: 4e8 }, { totalCash: 32.7e9, totalCashPerShare: 30 }, 1e9],
    ['every other count is far lower', { sharesOutstanding: 2e8 }, { totalCash: 5.2e9, totalCashPerShare: 30 }, null],
    ['every other count is a little lower', { sharesOutstanding: 6e8 }, { totalCash: 26.4e9, totalCashPerShare: 30 }, null],
    ['every other count is higher', { sharesOutstanding: 1.2e9 }, { totalCash: 60e9, totalCashPerShare: 30 }, null],
    ['there is no other count', {}, { totalCash: 0, totalCashPerShare: 0 }, null],
    ['all counts are zero', { sharesOutstanding: 0, impliedSharesOutstanding: 0 }, { totalCash: 0, totalCashPerShare: 30 }, null],
  ])('uses the count of all shares only if another one agrees: %s', (_why, stats, cash, shares) => {
    const p = buildFundamentalsPayload('X', {
      ...richQuoteSummary,
      financialData: { ...richQuoteSummary.financialData, totalCash: undefined, totalCashPerShare: undefined, ...cash },
      defaultKeyStatistics: { ...richQuoteSummary.defaultKeyStatistics, sharesOutstanding: undefined, ...stats },
    }, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)
    expect(p.dcf.inputs.shares).toBe(shares)
    expect(p.dcf.scenarios.base === null).toBe(shares === null)
    // A band on the analysts' target alone called one of them cheap.
    expect(p.bands === null).toBe(shares === null)
    expect(p.signal === null).toBe(shares === null)
    if (shares === null) expect(p.dcf.notApplicable).toMatch(/^No other figure of Yahoo confirms its count of all shares/)
    else expect(p.dcf.unavailable).toBeNull()
  })

  it('runs all three DCF scenarios with bear < base < bull ordering', () => {
    expect(payload.dcf.inputs.fcf0).toBe(8_000_000_000) // financialData wins over statements
    expect(payload.dcf.inputs.shares).toBe(1_000_000_000)
    const { bear, base, bull } = payload.dcf.scenarios
    expect(bear).not.toBeNull()
    expect(base).not.toBeNull()
    expect(bull).not.toBeNull()
    expect(bear!.valuePerShare).toBeLessThan(base!.valuePerShare)
    expect(base!.valuePerShare).toBeLessThan(bull!.valuePerShare)
    expect(payload.anchors.dcfBase).toBe(base!.valuePerShare)
    expect(payload.anchors.analystTarget).toBe(180)
    // forwardEps 8 × forwardPE 20
    expect(payload.anchors.forwardEarningsHeuristic).toBe(160)
  })

  it('computes bands, signal, technicals, and 52w range coherently', () => {
    expect(payload.price).toBe(150)
    expect(payload.bands).not.toBeNull()
    expect(payload.signal).not.toBeNull()
    expect(['Below buy-zone upper bound', 'Above sell-zone lower bound', 'Inside neutral band'])
      .toContain(payload.signal!.label)

    const t = payload.technicals
    expect(t.sma20).not.toBeNull()
    expect(t.sma200).not.toBeNull()
    expect(t.rsi14).toBeGreaterThanOrEqual(0)
    expect(t.rsi14).toBeLessThanOrEqual(100)
    expect(t.atr14).not.toBeNull()
    const lastClose = closes[closes.length - 1]
    expect(t.atrStopLong).toBeCloseTo(lastClose - 2 * t.atr14!, 10)
    expect(t.atrStopShort).toBeCloseTo(lastClose + 2 * t.atr14!, 10)

    const r = payload.range52w
    expect(r.high).toBeGreaterThan(r.low!)
    expect(r.position).toBeGreaterThanOrEqual(0)
    // fib retracements descend from the high
    expect(payload.fibRetracement!.fib382).toBeGreaterThan(payload.fibRetracement!.fib500)
    expect(payload.fibRetracement!.fib500).toBeGreaterThan(payload.fibRetracement!.fib618)
  })

  it('aligns against SPY and scores relative strength', () => {
    expect(payload.relative.alignedSessions).toBe(320) // identical calendars
    expect(payload.relative.correlationVsSpy).not.toBeNull()
    expect(payload.relative.excessReturn60dVsSpy).not.toBeNull()
    expect(payload.researchScore).toBeTruthy()
    expect(payload.pivots).not.toBeNull()
    expect(payload.ma200Regime).not.toBeNull() // 320 ≥ 220 bars
    expect(payload.dataLineage.sources.length).toBeGreaterThan(0)
  })

  // Q-078 wave 2 (2026-07-17): the first measurement after this suite landed
  // scored the file at 32.78 — 275 mutants SURVIVED because line coverage is
  // not value coverage: the assertions above touch a subset of the payload.
  // This block pins the numeric payload DENSELY (goldens generated from this
  // exact fixture; update from the failure diff on intended changes).

  it('DENSE GOLDENS: technicals block to 6 decimals', () => {
    const t = payload.technicals
    expect(t.sma20).toBeCloseTo(159.7960414, 6)
    expect(t.sma50).toBeCloseTo(156.232829, 6)
    expect(t.sma200).toBeCloseTo(140.1290404, 6)
    expect(t.rsi14).toBeCloseTo(82.63741586, 6)
    expect(t.macd.line).toBeCloseTo(1.763914905, 8)
    expect(t.macd.signal).toBeCloseTo(1.652314666, 8)
    expect(t.macd.histogram).toBeCloseTo(0.1116002383, 8)
    expect(t.bollinger.mid).toBeCloseTo(159.7960414, 6)
    expect(t.bollinger.upper).toBeCloseTo(163.0138537, 6)
    expect(t.bollinger.lower).toBeCloseTo(156.578229, 6)
    expect(t.bollinger.pctB).toBeCloseTo(0.9618517816, 8)
    expect(t.atr14).toBeCloseTo(1.245320725, 8)
    expect(t.atrStopLong).toBeCloseTo(160.2777047, 6)
    expect(t.atrStopShort).toBeCloseTo(165.2589876, 6)
    expect(t.trendLabel).toBe('SMA50 above SMA200')
    // MIGRATION NOTE (Q110-Q2, 2026-09-05). This golden was 0.005516396121 and
    // it FROZE A BUG: `maxDrawdown` divided the largest absolute drop by the
    // final running peak instead of the peak standing when it happened, which
    // can only ever understate. The old golden matches the buggy formula to
    // 1e-12; the value below matches an INDEPENDENT oracle to 1e-12 (recomputed
    // from this file's own `series(320)` without touching the implementation).
    //
    // A dense golden is a snapshot, and a snapshot of wrong output ratifies the
    // wrongness — this one made the bug look deliberate for as long as it stood.
    // The property version lives in __tests__/quant/maxDrawdown.regression.test.ts
    // and checks an oracle against all 56 fixtures, which is what should have
    // caught this.
    expect(t.maxDrawdownPct).toBeCloseTo(0.005608197080703907, 10)
    expect(t.sharpe).toBeCloseTo(7.700214771, 6)
      // MIGRATION NOTE — Q110-Q4b (2026-09-06): LPM2 denominator is N, not n_d.
    expect(t.sortino).toBeCloseTo(22.25661304, 6)  // was 13.70744206 (n_d)
    expect(t.vol20dAnnualized).toBeCloseTo(0.04424044097, 9)
    expect(t.vol60dAnnualized).toBeCloseTo(0.04459447364, 9)
    expect(t.volRegime20over60).toBeCloseTo(0.992061064, 8)
  })

  it('DENSE GOLDENS: DCF scenarios, bands, anchors, volatility', () => {
    // MIGRATION NOTE — Q-086 (2026-10-17): FCFE, no net-debt bridge. This fixture
    // carries a balance sheet (30e9 + 5e9 debt, 20e9 cash) of the kind Yahoo
    // stopped sending on the tickers measured, so here every per-share value
    // rises by exactly 15e9 / 1e9 shares = $15 and the composite bands (median
    // anchor 160) do not move. That holds for an ADMITTED name only: a refused
    // name loses its bands and signal (see the B1 + B5 suite below).
    const base = payload.dcf.scenarios.base!
    expect(payload.dcf.model).toBe('FCFE')
    expect(payload.dcf.notApplicable).toBeNull()
    expect(base.enterpriseValue).toBeCloseTo(146538889000, -4)
    expect(base.equityValue).toBeCloseTo(146538889000, -4)
    expect(base.valuePerShare).toBeCloseTo(146.538889, 5)
    expect(base.pvExplicit).toBeCloseTo(36815975170, -4)
    expect(base.pvTerminal).toBeCloseTo(109722913800, -4)
    expect(base.terminalValueRaw).toBeCloseTo(168822303600, -4)
    expect(base.netDebtUsed).toBe(0) // FCFE: levered FCF is already after debt service
    // Q-274: what the settings alone decide, against fractions computed outside this code.
    expect(payload.dcf.effect!.multiple).toBeCloseTo(base.enterpriseValue / 8e9, 9)
    expect(payload.dcf.effect!.onePointMore).toBeCloseTo(-0.13545, 5)
    expect(payload.dcf.effect!.onePointLess).toBeCloseTo(0.1848, 5)
    expect(payload.dcf.scenarios.bear!.valuePerShare).toBeCloseTo(96, 4)
    expect(payload.dcf.scenarios.bull!.valuePerShare).toBeCloseTo(205.6943245, 5)

    expect(payload.bands!.fairValueMid).toBeCloseTo(160, 8) // median of 146.5/180/160
    expect(payload.bands!.buyZoneHigh).toBeCloseTo(142.4, 6)
    expect(payload.bands!.sellZoneLow).toBeCloseTo(171.6, 6)
    expect(payload.anchors).toEqual({
      dcfBase: base.valuePerShare, analystTarget: 180, forwardEarningsHeuristic: 160,
    })
    expect(payload.volatility.annualized).toBeCloseTo(0.04488440636, 9)
    expect(payload.volatility.sampleDays).toBe(320)
  })

  it('DENSE GOLDENS: research score, 52w range, fib, relative, pivots, regime', () => {
    // MIGRATION NOTE (Q-175, 2026-12-06): total was 55.91357202 and quality 65. D/E
    // 55 (percent) was read as 55x and took the -15 high-leverage penalty; as 0.55x it
    // takes no adjustment, so quality is 50+20+10 = 80 and the total moves by
    // 15 x 25% (quality weight; every pillar observed) = +3.75.
    expect(payload.researchScore.total).toBeCloseTo(59.66357202, 6)
    expect(payload.researchScore.pillars.map((p) => p.score)[0]).toBe(55)
    expect(payload.researchScore.pillars.map((p) => p.score)[1]).toBe(80)
    expect(payload.researchScore.pillars[2].score).toBeCloseTo(37.78752805, 6)
    expect(payload.researchScore.pillars[3].score).toBeCloseTo(55.44471564, 6)
    expect(payload.researchScore.pillars[4].score).toBeCloseTo(66.78082192, 6)

    // 320 bars of one a day: all of them are in the past year, and the first has the low.
    const [high, low] = [Math.max(...ohlc.map((b) => b.high)), ohlc[0].low]
    expect(payload.range52w).toEqual({ high, low, position: (150 - low) / (high - low) })
    expect(payload.fibRetracement!.fib382).toBeCloseTo(high - 0.382 * (high - low), 6)
    expect(payload.fibRetracement!.fib500).toBeCloseTo((high + low) / 2, 6)
    expect(payload.fibRetracement!.fib618).toBeCloseTo(high - 0.618 * (high - low), 6)

    expect(payload.relative.correlationVsSpy).toBeCloseTo(1, 8) // same sin phase
    expect(payload.relative.excessReturn20dVsSpy).toBeCloseTo(0.01432068639, 9)
    expect(payload.relative.excessReturn60dVsSpy).toBeCloseTo(0.04537263031, 9)

    expect(payload.pivots!.pivot).toBeCloseTo(162.7400219, 6)
    expect(payload.pivots!.r1).toBeCloseTo(163.1966704, 6)
    expect(payload.pivots!.r2).toBeCloseTo(163.6249946, 6)
    expect(payload.pivots!.r3).toBeCloseTo(164.0816431, 6)
    expect(payload.pivots!.s1).toBeCloseTo(162.3116976, 6)
    expect(payload.pivots!.s2).toBeCloseTo(161.8550492, 6)
    expect(payload.pivots!.s3).toBeCloseTo(161.4267249, 6)

    expect(payload.signal).toEqual({
      label: 'Inside neutral band',
      detail: 'Between buy-zone and sell-zone vs fair value ~160.00 — model is not aggressive either way.',
    })
    expect(payload.ma200Regime!.zone).toBe('HEALTHY_BULL')
    expect(payload.ma200Regime!.dipSignal).toBe('IN_TREND')
    expect(payload.ma200Regime!.deviationPct).toBeCloseTo(7.044192642, 6)
    expect(payload.ma200Regime!.slopePct).toBeCloseTo(0.03041242190, 8)
    expect(payload.ma200Regime!.slopePositive).toBe(true)
  })
})

describe('buildFundamentalsPayload — when the stock\'s day ends (Q-203)', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const build = (timing?: { running: boolean; endsWithNewYork: boolean }) =>
    buildFundamentalsPayload('X', {}, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, timing)

  it('a day that ends with New York\'s gets a correlation and no reason', () => {
    expect(build({ running: false, endsWithNewYork: true }).relative).toMatchObject({ correlationVsSpy: expect.closeTo(1, 8), correlationUnavailable: null })
  })

  it('any other day gets the reason, and keeps the excess returns', () => {
    const { relative } = build({ running: false, endsWithNewYork: false })
    expect(relative.correlationVsSpy).toBeNull()
    expect(relative.correlationUnavailable).toMatch(/only for exchanges in the Americas/)
    expect(relative.excessReturn60dVsSpy).not.toBeNull()
  })

  it.each([
    [30, true, /at least 30 shared daily returns, and there are 29/],
    [30, false, /only for exchanges in the Americas/],
    [31, true, null],
    [31, false, /only for exchanges in the Americas/],
  ])('with %i shared days (ends with New York: %s) the reason is %s', (shared, endsWithNewYork, reason) => {
    const { relative } = buildFundamentalsPayload('X', {}, closes, dates, ohlc, spy.closes.slice(-shared), spy.dates.slice(-shared), 150, Q, undefined, { running: false, endsWithNewYork })
    expect(relative.alignedSessions).toBe(shared)
    expect(relative.correlationUnavailable).toEqual(reason && expect.stringMatching(reason))
    expect(relative.correlationVsSpy === null).toBe(reason !== null)
  })

  it('pivots come from the last finished day, and name it', () => {
    const from = (i: number) => ({ pivot: expect.closeTo((ohlc.at(i)!.high + ohlc.at(i)!.low + ohlc.at(i)!.close) / 3, 10), session: dates.at(i) })
    expect(build({ running: false, endsWithNewYork: true }).pivots).toMatchObject(from(-1))
    expect(build({ running: true, endsWithNewYork: true }).pivots).toMatchObject(from(-2))
    expect(build({ running: true, endsWithNewYork: true }).pivotsUnavailable).toBeNull()
  })

  it('a session that has one price for high and low gives no pivots, and says so', () => {
    // Seen from Yahoo: Hong Kong's half days, a day without trades, every mutual fund.
    const flat = ohlc.map((bar, i) => (i === ohlc.length - 1 ? { ...bar, high: bar.close, low: bar.close } : bar))
    const payload = buildFundamentalsPayload('X', {}, closes, dates, flat, spy.closes, spy.dates, 150, Q, undefined, { running: false, endsWithNewYork: true })
    expect(payload.pivots).toBeNull()
    expect(payload.pivotsUnavailable).toContain(dates.at(-1))
  })

  it('while a session runs, only the finished one decides whether there are pivots', () => {
    const flatAt = (i: number) => ohlc.map((bar, k) => (k === ohlc.length + i ? { ...bar, high: bar.close, low: bar.close } : bar))
    const of = (bars: typeof ohlc) => buildFundamentalsPayload('X', {}, closes, dates, bars, spy.closes, spy.dates, 150, Q, undefined, { running: true, endsWithNewYork: true })
    expect(of(flatAt(-1))).toMatchObject({ pivots: { session: dates.at(-2) }, pivotsUnavailable: null })
    expect(of(flatAt(-2))).toMatchObject({ pivots: null, pivotsUnavailable: expect.stringContaining(`a single price for ${dates.at(-2)}.`) })
  })

  it.each([
    ['this symbol', [[], []], [spy.closes, spy.dates]],
    ['SPY', [closes, dates], [[], []]],
  ] as [string, [number[], string[]], [number[], string[]]][])('says that the price history of %s did not load, instead of counting to zero', (which, own, other) => {
    const { relative, pivots, pivotsUnavailable } = buildFundamentalsPayload('X', {}, own[0], own[1], own[0].length ? ohlc : [], other[0], other[1], 150, Q, undefined, { running: false, endsWithNewYork: true })
    expect(relative.correlationUnavailable).toBe(`No beta or correlation to SPY: the price history of ${which} did not load.`)
    if (which === 'SPY') expect(pivots).not.toBeNull()
    else expect(pivotsUnavailable).toBe('No pivots: the price history of this symbol did not load.')
  })

  it('a first day that is still running gives no pivots, and says so', () => {
    const { pivots, pivotsUnavailable } = buildFundamentalsPayload('X', {}, [1], ['2026-12-23'], ohlc.slice(0, 1), spy.closes, spy.dates, 1, Q, undefined, { running: true, endsWithNewYork: true })
    expect([pivots, pivotsUnavailable]).toEqual([null, 'No pivots: our price history has no finished session.'])
  })

  it('names the reason that a reload cannot cure before one that it can', () => {
    const { relative } = buildFundamentalsPayload('X', {}, closes, dates, ohlc, [], [], 150, Q, undefined, { running: false, endsWithNewYork: false })
    expect(relative.correlationUnavailable).toMatch(/only for exchanges in the Americas/)
  })

  it('says that a price that did not change has no correlation, and over how many sessions', () => {
    const { relative } = buildFundamentalsPayload('X', {}, closes.map((c, i) => (i < closes.length - 130 ? c : 1)), dates, ohlc, spy.closes, spy.dates, 1, Q, undefined, { running: false, endsWithNewYork: true })
    expect(relative).toMatchObject({ correlationVsSpy: null, correlationUnavailable: 'No correlation to SPY: the price did not change in the last 126 sessions.' })
  })

  it('without the timing there are no pivots, no correlation and no reason', () => {
    expect(build()).toMatchObject({ pivots: null, pivotsUnavailable: null, relative: { correlationVsSpy: null, correlationUnavailable: null } })
  })
})

describe('buildFundamentalsPayload — MINIMAL fixture (fail-closed)', () => {
  const { closes, dates, ohlc } = series(30)
  let payload: ReturnType<typeof buildFundamentalsPayload>
  beforeEach(() => { payload = buildFundamentalsPayload(
    'BARE', {}, closes, dates, ohlc, [], [], null, Q,
  ) })

  it('never throws; degrades to nulls/empties without modules', () => {
    expect(payload.symbol).toBe('BARE')
    expect(payload.narrative.name).toBe('BARE') // falls back to symbol
    expect(payload.dcf.inputs.fcf0).toBeNull()
    expect(payload.dcf.scenarios).toEqual({ bear: null, base: null, bull: null })
    expect(payload.anchors.forwardEarningsHeuristic).toBeNull()
    expect(payload.price).toBeNull() // no currentPrice anywhere
    expect(payload.bands).toBeNull()
    expect(payload.signal).toBeNull()
    expect(payload.ma200Regime).toBeNull() // < 220 bars
    expect(payload.relative.alignedSessions).toBe(0)
    expect(payload.relative.correlationVsSpy).toBeNull()
    expect(payload.technicals.sma200).toBeNull() // < 200 bars
  })
})

describe('buildFundamentalsPayload — BRANCH fixture (fallback chains)', () => {
  const { closes, dates, ohlc } = series(120)

  it('FCF falls back to OCF − |capex| from the statements', () => {
    const qs = {
      // Classification present: without it the DCF now refuses (fails closed, accountant B2).
      summaryProfile: { sector: 'Technology', industry: 'Software' },
      defaultKeyStatistics: { sharesOutstanding: 1e9, impliedSharesOutstanding: 1e9 },
      cashflowStatementHistory: {
        cashflowStatements: [
          { totalCashFromOperatingActivities: 10e9, capitalExpenditures: -3e9 },
        ],
      },
    }
    const p = buildFundamentalsPayload('X', qs, closes, dates, ohlc, [], [], 100, Q)
    expect(p.dcf.inputs.fcf0).toBe(7e9) // 10e9 − |−3e9|
    expect(p.dcf.inputs.fcf0Source).toBe('statement.ocfLessCapex')
    expect(p.dcf.scenarios.base).not.toBeNull()
  })

  // Q-238: it used 18 when Yahoo's statistics had no forward P/E, up to three times the price.
  it.each([
    ['the forward P/E', { forwardPE: 20, trailingPE: 22 }, 100],
    ['the trailing one without it', { trailingPE: 22 }, 110],
    ['neither: no figure, not one on an invented P/E', {}, null],
    ['a negative one: no figure', { forwardPE: -4 }, null],
  ])('forward heuristic uses the P/E on show: %s', (_which, pe, expected) => {
    const p = buildFundamentalsPayload('X', { financialData: { currentPrice: 100 }, defaultKeyStatistics: { forwardEps: 5, forwardPE: 99 } },
      closes, dates, ohlc, [], [], 100, Q, undefined, undefined, { quoteType: 'EQUITY', marketCap: 1e11, ...pe })
    expect(p.anchors.forwardEarningsHeuristic).toBe(expected)
  })

  it('price falls back to financialData.currentPrice when no live price', () => {
    const p = buildFundamentalsPayload('X', {
      financialData: { currentPrice: 77.5 },
    }, closes, dates, ohlc, [], [], null, Q)
    expect(p.price).toBe(77.5)
  })
})

describe('Q-086: an FCF DCF is refused where it does not apply', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const build = (industry: string) => buildFundamentalsPayload(
    'BANK', { ...richQuoteSummary, summaryProfile: { ...(richQuoteSummary.summaryProfile as object), industry } },
    closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW,
  )

  it.each(['Banks - Diversified', 'Banks - Regional', 'Insurance - Diversified', 'Capital Markets'])('%s: no scenario, and the reason', (industry) => {
    const p = build(industry)
    expect(p.dcf.scenarios).toEqual({ bear: null, base: null, bull: null })
    expect(p.dcf.notApplicable).toMatch(/does not apply/)
    expect(p.anchors.dcfBase).toBeNull()
  })

  // Re-titled (accountant B3): the old test, "a payments network is not a
  // bank: Credit Services keeps its DCF", approved a label that also holds card
  // and consumer lenders. No field separates them, so the label is refused.
  it.each(['Credit Services', 'Asset Management'])('%s is a mixed label and is refused, with that reason', (industry) => {
    const p = build(industry)
    expect(p.dcf.scenarios.base).toBeNull()
    expect(p.dcf.notApplicable).toMatch(/no field separates them/)
  })

  it.each(['REIT - Mortgage', 'Financial Conglomerates', 'Mortgage Finance', 'Insurance - Life', 'Banks—Regional'])(
    '%s is refused (accountant B3: the first two were admitted)', (industry) => {
      expect(build(industry).dcf.notApplicable).toMatch(/balance sheet is the product/)
    })

  it('Insurance Brokers and exchanges are fee businesses and keep their DCF', () => {
    for (const industry of ['Insurance Brokers', 'Financial Data & Stock Exchanges']) {
      const p = buildFundamentalsPayload('X', { ...richQuoteSummary, summaryProfile: { sector: 'Financial Services', industry } },
        closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)
      expect(p.dcf.notApplicable, industry).toBeNull()
      expect(p.dcf.scenarios.base, industry).not.toBeNull()
    }
  })
})

describe('Q-086 accountant B2: the refusal fails CLOSED on missing classification', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const run = (over: Record<string, unknown>) => {
    const { summaryProfile: _sp, ...rest } = richQuoteSummary as Record<string, unknown>
    return buildFundamentalsPayload('X', { ...rest, ...over }, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)
  }

  it('no profile at all: refused, with the reason', () => {
    const p = run({})
    expect(p.dcf.scenarios.base).toBeNull()
    expect(p.dcf.notApplicable).toMatch(/sector and industry are unavailable/)
  })

  it('a profile with no industry and no sector: refused', () => {
    expect(run({ summaryProfile: { longName: 'X' } }).dcf.notApplicable).toMatch(/unavailable/)
  })

  it('summaryProfile {} no longer hides a populated assetProfile', () => {
    expect(run({ summaryProfile: {}, assetProfile: { sector: 'Financial Services', industry: 'Banks - Regional' } }).dcf.notApplicable)
      .toMatch(/Banks - Regional/)
  })

  it('a non-string industry is not read as an industry', () => {
    expect(run({ summaryProfile: { industry: 42 } }).dcf.notApplicable).toMatch(/unavailable/)
  })

  it('Financial Services with no industry is refused; another sector with no industry is not', () => {
    expect(dcfApplicability({ sector: 'Financial Services', industry: null })).toMatch(/industry unavailable/)
    expect(dcfApplicability({ sector: 'Technology', industry: null })).toBeNull()
  })

  it('an unrecognised Financial Services label is refused by default (allowlist, not denylist)', () => {
    // A lender label Yahoo adds tomorrow must not slip through a denylist.
    expect(dcfApplicability({ sector: 'Financial Services', industry: 'Specialty Lending' })).toMatch(/only Insurance Brokers and Financial Data & Stock Exchanges are admitted/)
    expect(dcfApplicability({ sector: 'Technology', industry: 'Specialty Lending' })).toBeNull()
  })
})

describe('Q-086 accountant B1 + B5: a refused name gets no bands, signal or band score', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const build = (industry: string, sector = 'Technology') => buildFundamentalsPayload(
    'X', { ...richQuoteSummary, summaryProfile: { ...(richQuoteSummary.summaryProfile as object), sector, industry } },
    closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW,
  )

  it('the same company, refused, draws no buy/sell zones from the remaining anchors', () => {
    const admitted = build('Software')
    const refused = build('Banks - Regional', 'Financial Services')
    // Before the refusal existed the bank got the admitted row's numbers; that
    // the composite moved for refused names is the migration B1 says to record.
    expect(admitted.bands?.fairValueMid).not.toBeNull()
    expect(admitted.signal).not.toBeNull()
    expect(refused.bands).toBeNull()
    expect(refused.signal).toBeNull()
    // The band pillar takes its no-band branch rather than scoring a band
    // drawn from two anchors.
    // MIGRATION NOTE (Q-162, 2026-11-19): the no-band branch was pinned as
    // `{ score: 50, detail: 'Bands unavailable.' }` — a neutral 50 imputed into
    // the total. It is now null and excluded from the total (see N8 below).
    const bandPillar = (p: typeof refused) => p.researchScore.pillars.find((x: { name: string }) => x.name === 'Valuation band fit')
    expect(bandPillar(refused)).toEqual({
      name: 'Valuation band fit', score: null, weight: 0.15, state: 'missing', detail: 'No valuation band was drawn — not scored.',
    })
    expect(bandPillar(admitted)?.score).not.toBeNull()
    expect(bandPillar(admitted)?.state).toBe('observed')
  })

  it('a missing input (not a refusal) still draws bands, and the methodology names only the anchors used', () => {
    const { defaultKeyStatistics, ...rest } = richQuoteSummary as Record<string, unknown>
    const p = buildFundamentalsPayload('X', { ...rest, defaultKeyStatistics: { ...(defaultKeyStatistics as object), impliedSharesOutstanding: undefined } },
      closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)
    expect(p.dcf.unavailable).toMatch(/no count of all shares/)
    expect(p.dcf.notApplicable).toBeNull()
    expect(p.bands?.methodology).toMatch(/median of 2 anchor\(s\) \(analyst mean target, forward EPS × P\/E heuristic\)/)
    expect(p.bands?.methodology).not.toMatch(/DCF/)
  })
})

describe('Q-086 accountant S1/S2/S4/S7: scenarios say what they computed', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const build = (q: Partial<FundamentalsQuery>, over: Record<string, unknown> = {}) =>
    buildFundamentalsPayload('X', { ...richQuoteSummary, ...over }, closes, dates, ohlc, spy.closes, spy.dates, 150, { ...Q, ...q }, undefined, undefined, QUOTE_ROW)

  it('the bull rate is never above base and no longer pinned at an absolute 6%', () => {
    // 4.0%: the base spread itself is under MIN_RATE_SPREAD, so that DCF is refused outright.
    for (const wacc of [0.045, 0.05, 0.06, 0.065, 0.07, 0.09, 0.12]) {
      const r = scenarioRates({ wacc, terminalGrowth: 0.025 })
      expect(r.bull, String(wacc)).toBeLessThanOrEqual(r.base)
      expect(r.bear).toBeGreaterThan(r.base)
      expect(r.bull - 0.025).toBeGreaterThanOrEqual(MIN_RATE_SPREAD - 1e-12)
    }
    // 6.5% and 7% now differ (the old floor gave 6% for both).
    expect(scenarioRates({ wacc: 0.065, terminalGrowth: 0.025 }).bull).toBeCloseTo(0.055, 12)
    expect(scenarioRates({ wacc: 0.07, terminalGrowth: 0.025 }).bull).toBeCloseTo(0.06, 12)
  })

  it('values are ordered bear ≤ base ≤ bull across the slider range, or a note says why not', () => {
    for (const wacc of [0.05, 0.06, 0.07, 0.09, 0.12]) {
      const p = build({ wacc })
      const s = p.dcf.scenarios
      if (s.bear && s.base && s.bull) {
        expect(s.bear.valuePerShare, String(wacc)).toBeLessThanOrEqual(s.base.valuePerShare)
        expect(s.base.valuePerShare, String(wacc)).toBeLessThanOrEqual(s.bull.valuePerShare)
      }
    }
    expect(scenarioOrderNote({ gBear: 0.12, gBase: 0.05, gBull: 0 }, { base: 0.09, bull: 0.08 })).toMatch(/not ordered/)
    expect(scenarioOrderNote({ gBear: 0.02, gBase: 0.05, gBull: 0.09 }, { base: 0.09, bull: 0.08 })).toBeNull()
  })

  it('a discount rate within MIN_RATE_SPREAD of terminal growth is refused with a reason, not 105,000/sh', () => {
    const p = build({ wacc: 0.0501, terminalGrowth: 0.05 })
    expect(p.dcf.scenarios.base).toBeNull()
    expect(p.dcf.unavailable).toMatch(/within 2 points of terminal growth/)
  })

  it('a reporting currency that differs from the quote currency is refused', () => {
    const p = build({}, {
      financialData: { ...(richQuoteSummary.financialData as object), financialCurrency: 'TWD' },
      price: { currency: 'USD' },
    })
    expect(p.dcf.scenarios.base).toBeNull()
    expect(p.dcf.notApplicable).toMatch(/reported in TWD and the price is quoted in USD/)
  })

  it('a non-positive fallback cash flow gives a reason, not a silent dash', () => {
    const { financialData, ...rest } = richQuoteSummary as Record<string, unknown>
    const p = buildFundamentalsPayload('X', {
      ...rest,
      financialData: { ...(financialData as object), freeCashflow: undefined },
      cashflowStatementHistory: { cashflowStatements: [{ totalCashFromOperatingActivities: 1e9, capitalExpenditures: -3e9 }] },
    }, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)
    expect(p.dcf.inputs.fcf0).toBeNull()
    expect(p.dcf.unavailable).toMatch(/no positive free cash flow/)
  })

  // Q-300: Equinor had 32 of free cash flow and 24 from operations, and a value of six times its price.
  describe('a free cash flow above the cash from operations it is a part of', () => {
    const { financialData, ...rest } = richQuoteSummary as Record<string, unknown>
    const from = (freeCashflow: unknown, operatingCashflow: unknown, more = {}) => buildFundamentalsPayload('X', {
      ...rest, cashflowStatementHistory: undefined, financialData: { ...(financialData as object), freeCashflow, operatingCashflow }, ...more,
    }, closes, dates, ohlc, spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW)

    it.each([[3.2e9, 2.4e9], [1.01e9, 1e9], [1e9, -2e9]])('%d of %d gives no value, and the reason', (free, operating) => {
      const p = from(free, operating)
      expect(p.dcf.inputs.fcf0).toBeNull()
      expect(p.dcf.scenarios).toEqual({ bear: null, base: null, bull: null })
      expect(p.anchors.dcfBase).toBeNull()
      expect(p.dcf.unavailable).toBe("Yahoo's free cash flow is higher than its cash from operations. Cash from operations less capital expenditure cannot be, so the figure is not used.")
    })

    it.each([[2.4e9, 2.4e9], [0.6e9, 1e9], [1e9, undefined], [1e9, null]])('%d of %s is used', (free, operating) => {
      expect(from(free, operating).dcf).toMatchObject({ unavailable: null, inputs: { fcf0: free, fcf0Source: 'financialData.freeCashflow' } })
    })

    it('the annual statement takes its place where there is one', () => {
      const p = from(3.2e9, 2.4e9, { cashflowStatementHistory: { cashflowStatements: [{ totalCashFromOperatingActivities: 2e9, capitalExpenditures: -1.4e9 }] } })
      expect(p.dcf).toMatchObject({ unavailable: null, inputs: { fcf0: 0.6e9, fcf0Source: 'statement.ocfLessCapex' } })
    })

    it('a negative one still has its own reason', () => {
      expect(from(-1e9, -2e9).dcf.unavailable).toMatch(/no positive free cash flow/)
    })
  })

  it('records which cash-flow field fired, and the discount rate under its own name', () => {
    const p = build({})
    expect(p.dcf.inputs.fcf0Source).toBe('financialData.freeCashflow')
    expect(p.dcf.inputs.discountRate).toBe(Q.wacc)
  })
})

describe('Q-086 accountant re-gate (N1, N2, N3a, N5, N8)', () => {
  const { closes, dates, ohlc } = series(320)
  const spy = series(320, 0.0008)
  const build = (q: Partial<FundamentalsQuery> = {}, over: Record<string, unknown> = {}, quoteCurrency?: string | null) =>
    buildFundamentalsPayload('X', { ...richQuoteSummary, ...over }, closes, dates, ohlc, spy.closes, spy.dates, 150, { ...Q, ...q }, quoteCurrency, undefined, QUOTE_ROW)

  it('N5: an exact 2pp spread runs on every slider cell, and 1.5pp is refused', () => {
    for (const [wacc, tg] of [[0.06, 0.04], [0.055, 0.035], [0.045, 0.025], [0.05, 0.03], [0.065, 0.045], [0.07, 0.05]]) {
      expect(build({ wacc, terminalGrowth: tg }).dcf.unavailable, `${wacc}/${tg}`).toBeNull()
    }
    expect(build({ wacc: 0.06, terminalGrowth: 0.045 }).dcf.unavailable).toMatch(/within 2 points/)
  })

  it('N2: a known reporting currency with an unknown quote currency is refused', () => {
    const fd = { ...(richQuoteSummary.financialData as object), financialCurrency: 'TWD' }
    expect(build({}, { financialData: fd }, null).dcf.notApplicable).toMatch(/price's currency is unavailable/)
    expect(build({}, { financialData: fd }, 'TWD').dcf.notApplicable).toBeNull()
  })

  it('CANNOT do (N2 residual): with no reporting currency at all, the check cannot run, and the DCF does', () => {
    // A known residual, asserted so a green run is not read as proof.
    expect(build({}, {}, 'USD').dcf.notApplicable).toBeNull()
    expect(build({}, {}, null).dcf.notApplicable).toBeNull()
  })

  it('N1: a Real Estate company with no industry is refused (it could be a mortgage REIT)', () => {
    const p = build({}, { summaryProfile: { sector: 'Real Estate' } })
    expect(p.dcf.notApplicable).toMatch(/mortgage REIT .* cannot be ruled out/)
    expect(build({}, { summaryProfile: { sector: 'Real Estate', industry: 'REIT - Industrial' } }).dcf.notApplicable).toBeNull()
  })

  it('N3a: each refusal branch gives a reason that is true of what it caught', () => {
    expect(dcfApplicability({ sector: 'Financial Services', industry: 'Shell Companies' })).toMatch(/no operating business/)
    expect(dcfApplicability({ sector: 'Financial Services', industry: 'Specialty Lending' })).toMatch(/only Insurance Brokers and Financial Data & Stock Exchanges are admitted/)
    expect(dcfApplicability({ sector: 'Financial Services', industry: 'Specialty Lending' })).not.toMatch(/deposits, reserves/)
    expect(dcfApplicability({ sector: 'Financial Services', industry: 'Banks - Regional' })).toMatch(/deposits, reserves, borrowings/)
  })

  // MIGRATION NOTE (Q-162, 2026-11-19): N8 asserted the total equals the
  // FIXED-weight sum over all five pillars — which, for a refused name, counted
  // the band pillar's imputed 50 at 15%. The band pillar is now null and the
  // total is the weighted mean of the four observed pillars, rescaled over 85%.
  it('N8: a refused name has a research score over its four observed pillars; the band pillar is excluded, not scored 50', () => {
    const refused = build({}, { summaryProfile: { sector: 'Financial Services', industry: 'Banks - Regional' } })
    const rs = refused.researchScore
    expect(rs.pillars[4].score).toBeNull()
    expect(rs.observedPillars).toBe(4)
    expect(rs.observedWeight).toBe(0.85)
    expect(rs.total).not.toBeNull()
    const pct = [20, 25, 20, 20]
    const observed = rs.pillars.slice(0, 4).map((p) => {
      expect(p.score).not.toBeNull()
      return p.score as number
    })
    expect(rs.total).toBeCloseTo(observed.reduce((acc, score, i) => acc + score * pct[i], 0) / 85, 6)
  })
})
// ─── Q-162 / DV-10b — no measured volatility, no bands ───────────────────────
//
// The route maps a failed chart fetch to closes = [] (app/api/fundamentals/
// [ticker]/route.ts) while quote() can still supply a price, so the anchors and
// the price are all present. Before Q-162 `annualizedVolFromCloses` returned a
// constant 0.22 for fewer than 8 closes and the user-visible buy/sell zones were
// sized on it; the methodology line printed "~22.0%".
describe('Q-162 DV-10b: no measured volatility → the bands are refused, never sized on 0.22', () => {
  const spy = series(320, 0.0008)
  let failedChart: ReturnType<typeof buildFundamentalsPayload>
  beforeEach(() => { failedChart = buildFundamentalsPayload('X', richQuoteSummary, [], [], [], spy.closes, spy.dates, 150, Q, undefined, undefined, QUOTE_ROW) })

  it('A6: a failed chart fetch reports volatility as null with a reason (was 0.22)', () => {
    expect(failedChart.volatility.annualized).toBeNull()
    expect(failedChart.volatility.sampleDays).toBe(0)
    expect(failedChart.volatility.unavailableReason).toBe(
      'Volatility could not be measured: 0 usable daily closes, and at least 8 are needed (the price history did not load, or is too short).',
    )
  })

  it('A6: the bands and the signal are refused, not computed on an imputed volatility', () => {
    // MIGRATION NOTE (accountant gate F2): this test also asserted
    // `JSON.stringify(failedChart)` did not match /22\.0%/ — which a band drawn
    // on priceBands' 0.20 default ("~20.0%") passes. The refusal is asserted as
    // `bands === null` here and for the NaN and zero-volatility cases below.
    expect(failedChart.bands).toBeNull()
    expect(failedChart.signal).toBeNull()
    // The anchors are all present: the refusal is volatility's, not the DCF's.
    expect(failedChart.dcf.notApplicable).toBeNull()
    expect(failedChart.anchors.analystTarget).toBe(180)
    expect(failedChart.anchors.dcfBase).not.toBeNull()
  })

  it('A6: the research score loses momentum, relative strength and band — 45% observed, so no total', () => {
    const rs = failedChart.researchScore
    expect(rs.pillars.map((p) => p.score === null)).toEqual([false, false, true, true, true])
    expect(rs.observedWeight).toBe(0.45)
    expect(rs.total).toBeNull()
  })

  // The no-regression evidence for bands WITH a volatility is the untouched
  // RICH golden above (buy 142.4 / sell 171.6 depend on volatility); this test
  // pins only the boundary, and fairValueMid does not depend on volatility.
  it('A6: the boundary — 7 usable closes refuse the bands, 8 draw them', () => {
    const s = series(8)
    const seven = buildFundamentalsPayload('X', richQuoteSummary, s.closes.slice(0, 7), s.dates.slice(0, 7), s.ohlc.slice(0, 7), [], [], 150, Q, undefined, undefined, QUOTE_ROW)
    const eight = buildFundamentalsPayload('X', richQuoteSummary, s.closes, s.dates, s.ohlc, [], [], 150, Q, undefined, undefined, QUOTE_ROW)
    expect(seven.volatility.annualized).toBeNull()
    expect(seven.volatility.unavailableReason).toMatch(/^Volatility could not be measured: 7 usable daily closes/)
    expect(seven.bands).toBeNull()
    expect(eight.volatility.annualized).not.toBeNull()
    expect(eight.volatility.unavailableReason).toBeNull()
    expect(eight.bands?.fairValueMid).toBeCloseTo(160, 8) // the same median anchor as the RICH golden
  })
})

// ─── Q-162 accountant gate F1 / F1b / F2 ─────────────────────────────────────

/** __SYNTHETIC__ fixture: daily moves of ~0.9%, so the measured volatility (~14.6%) is inside the live range of the band formula. */
function liveVolSeries(bars: number) {
  const closes: number[] = []
  const dates: string[] = []
  let level = 100
  for (let i = 0; i < bars; i++) {
    if (i > 0) level *= 1 + 0.0005 + Math.sin(i * 0.7) * 0.013
    closes.push(level)
    dates.push(new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  }
  return { closes, dates, ohlc: closes.map((c, i) => ({ open: i ? closes[i - 1] : c, high: c + 0.4, low: c - 0.4, close: c })) }
}

describe('Q-162 accountant gate: a volatility that is not a finite positive measurement never sizes a band', () => {
  const withCloses = (closes: number[]) => buildFundamentalsPayload(
    'X', richQuoteSummary, closes, closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10)),
    closes.map((c) => ({ open: c, high: c, low: c, close: c })), [], [], 150, Q, undefined, undefined, QUOTE_ROW,
  )

  it.each([
    { label: '5e-324 then 1e10', closes: [5e-324, 1e10, 100, 101, 102, 103, 104, 105, 106] },
    { label: '1e-300 then 1e300', closes: [1e-300, 1e300, 1, 2, 3, 4, 5, 6, 7] },
  ])('F1: an overflowing return ($label) → no volatility, no band, and the WIRE carries the reason (was a band on a 0.20 default, reason null)', ({ closes }) => {
    const p = withCloses(closes)
    expect(p.volatility.annualized).toBeNull()
    expect(p.bands).toBeNull()
    expect(p.signal).toBeNull()
    // On the wire NaN serialises to null; before the fix the reason was null too.
    const wire = JSON.parse(JSON.stringify(p))
    expect(wire.volatility.annualized).toBeNull()
    expect(wire.volatility.unavailableReason).toMatch(/non-finite daily return/)
    expect(wire.bands).toBeNull()
  })

  it('F1b: a flat series (20 identical closes) → no volatility and no band, not a band on the 0.05 floor (was 142.4 / 171.6)', () => {
    const p = withCloses(Array.from({ length: 20 }, () => 100))
    expect(p.volatility.annualized).toBeNull()
    expect(p.volatility.unavailableReason).toMatch(/no dispersion in their daily returns — a constant series, as from a stale or halted feed, is not a volatility measurement/)
    expect(p.bands).toBeNull()
    expect(p.signal).toBeNull()
    expect(p.researchScore.pillars[4].score).toBeNull()
  })

  it('F2: a band golden that can SEE volatility — measured vol inside the live range, values byte-identical to the pre-gate code', () => {
    // The RICH golden (142.4 / 171.6) sits on the 0.05 floor: its measured vol
    // is 0.0449, so ANY vol in [0, 0.05] — a wrong 0 included — reproduces it.
    // Here 0.05 < vol and 0.6 × vol < 0.12, so both margins move with vol.
    const s = liveVolSeries(320)
    const p = buildFundamentalsPayload('X', richQuoteSummary, s.closes, s.dates, s.ohlc, [], [], 150, Q, undefined, undefined, QUOTE_ROW)
    const vol = p.volatility.annualized as number
    expect(vol).toBe(0.1460239063591944) // captured on 8437c2d, before the gate
    expect(vol).toBeGreaterThan(0.05)
    expect(0.6 * vol).toBeLessThan(0.12)
    expect(p.bands?.fairValueMid).toBe(160)
    expect(p.bands?.buyZoneHigh).toBe(133.18170498951733) // captured on 8437c2d
    expect(p.bands?.sellZoneLow).toBe(181.58648626135624) // captured on 8437c2d
    // And the same values from the formula, independently: m = 0.08 + 0.6·vol, sell = 0.5·m + 0.35·vol.
    const m = 0.08 + 0.6 * vol
    expect(p.bands?.buyZoneHigh).toBeCloseTo(160 * (1 - m), 9)
    expect(p.bands?.sellZoneLow).toBeCloseTo(160 * (1 + 0.5 * m + 0.35 * vol), 9)
    expect(p.bands?.methodology).toContain('annualized vol (~14.6%)')
  })
})

// Q-301: it was the highest and lowest close of 252 sessions. Those of a new listing were up to 20% off,
// and 252 sessions are eight months of Bitcoin.
describe('the 52-week range', () => {
  /** One bar a day up to 2026-03-10, all alike but for the days named. */
  const range = (days: number, odd: Record<string, Partial<OhlcBar>> = {}) => {
    const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2026, 2, 10) - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
    const ohlc = dates.map((d) => ({ open: 100, high: 103, low: 98, close: 101, ...odd[d] }))
    return buildFundamentalsPayload('X', {}, ohlc.map((b) => b.close), dates, ohlc, [], [], 101, Q).range52w
  }

  it('is made of the highs and lows of the days, not of their closes', () => {
    expect(range(500, { '2025-09-01': { high: 131 }, '2025-10-01': { low: 71 } })).toEqual({ high: 131, low: 71, position: 0.5 })
  })

  it('begins a year before the last bar, by date', () => {
    expect(range(500, { '2025-03-10': { high: 131 }, '2025-03-11': { low: 71 } })).toMatchObject({ high: 103, low: 71 })
  })

  it('a listing of a few weeks has the range since then', () => {
    expect(range(25, { '2026-02-20': { high: 131 } })).toMatchObject({ high: 131, low: 98 })
  })

  it('is missing without bars', () => {
    expect(range(0)).toEqual({ high: null, low: null, position: null })
  })
})
