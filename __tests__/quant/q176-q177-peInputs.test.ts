/**
 * Q-176 + Q-177 — the P/E inputs of the fundamentals payload.
 *
 * Q-176: the third valuation anchor was forward EPS × a P/E. With the forward
 * P/E that product is the current price; with the trailing P/E it is the price
 * current price × forward EPS ÷ trailing EPS; with neither it used an invented P/E of 18.
 * None is evidence of value that does not come from the price, so all three are refused.
 * The two estimates that are left (DCF base, analyst target) are averaged only when
 * they fall on the same side of the price.
 *
 * Q-177: `trailingPE` was read from `defaultKeyStatistics`, where Yahoo never
 * sends it. It is on the `quote()` row the route already fetches.
 *
 * Every number here is constructed. No vendor value appears in this file.
 */
import { describe, expect, it } from 'vitest'
import {
  buildFundamentalsPayload, forwardEarningsAnchorRefusal, readTrailingPe,
  type FundamentalsQuery, type QuoteEarningsRow,
} from '@/lib/quant/buildFundamentalsPayload'
import { computeResearchScore, type ResearchScoreInput } from '@/lib/quant/researchScore'

const Q: FundamentalsQuery = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.05, gBull: 0.09 }

/** __SYNTHETIC__ fixture: a deterministic daily series with a volatility inside the band formula's live range. */
function series(bars: number, amp = 0.013) {
  const closes: number[] = []
  let level = 100
  for (let i = 0; i < bars; i++) {
    if (i > 0) level *= 1 + 0.0005 + Math.sin(i * 0.7) * amp
    closes.push(level)
  }
  const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  return { closes, dates, ohlc: closes.map((c) => ({ open: c, high: c + 0.4, low: c - 0.4, close: c })) }
}
const S = series(320)
const SPY = series(320, 0.006)

/** __SYNTHETIC__ company. `forwardPE` is price / forward EPS, as the ratio is defined. */
function summary(price: number, over: { stats?: Record<string, unknown>; fin?: Record<string, unknown> } = {}) {
  return {
    summaryProfile: { longName: 'X Corp', sector: 'Technology', industry: 'Software' },
    financialData: {
      freeCashflow: 4e9, targetMeanPrice: 90, returnOnEquity: 0.18, profitMargins: 0.15, debtToEquity: 80, ...over.fin,
    },
    defaultKeyStatistics: { sharesOutstanding: 1e9, forwardEps: 5, forwardPE: price / 5, trailingEps: 4, ...over.stats },
  }
}
const equity = (price: number, eps = 4): QuoteEarningsRow =>
  ({ quoteType: 'EQUITY', epsTrailingTwelveMonths: eps, ...(eps > 0 ? { trailingPE: price / eps } : {}) })

const build = (qs: Record<string, unknown>, price: number | null, quoteRow?: QuoteEarningsRow | null) =>
  buildFundamentalsPayload('X', qs, S.closes, S.dates, S.ohlc, SPY.closes, SPY.dates, price, Q, 'USD', quoteRow)

describe('Q-176: forward EPS × P/E is never an anchor', () => {
  it('property: where both estimates are on one side, the composite does not move when only the price moves', () => {
    // An anchor computed from the price would move it. Same DCF (~70), same target (90);
    // price and both P/Es scale together, as they do when only the price moves.
    const at = (price: number) => build(summary(price), price, equity(price))
    const mids = [40, 60, 100, 160].map((p) => at(p).bands!.fairValueMid)
    expect(mids[0]).not.toBeNull()
    for (const m of mids) expect(m).toBe(mids[0])
    expect(at(80).bands!.fairValueMid).toBeNull() // between them
  })

  it('the composite is the DCF base and the analyst target only, and the methodology names them', () => {
    const p = build(summary(100), 100, equity(100))
    const dcf = p.dcf.scenarios.base!.valuePerShare
    expect(p.bands!.fairValueMid).toBeCloseTo((dcf + 90) / 2, 10)
    expect(p.bands!.methodology).toMatch(/median of 2 anchor\(s\) \(DCF base, as of today; analyst mean target, normally 12 months ahead\)/)
    expect(p.anchors).toEqual({ dcfBase: dcf, analystTarget: 90, forwardEarningsHeuristic: null })
  })

  it.each([
    { path: 'forward P/E', stats: {}, quote: equity(100), reason: /forward EPS × forward P\/E is the current price again/ },
    { path: 'trailing P/E only', stats: { forwardPE: undefined }, quote: equity(100), reason: /current price × forward EPS ÷ trailing EPS/ },
    { path: 'no positive P/E', stats: { forwardPE: undefined }, quote: equity(100, -2), reason: /no positive P\/E is available, and none is assumed/ },
    { path: 'forward EPS missing', stats: { forwardEps: undefined, forwardPE: undefined }, quote: equity(100), reason: /reported no forward EPS/ },
    { path: 'forward EPS negative', stats: { forwardEps: -1, forwardPE: -100 }, quote: equity(100), reason: /forward EPS estimate is not positive/ },
  ])('$path: refused, with a reason the user can read', ({ stats, quote, reason }) => {
    const p = build(summary(100, { stats }), 100, quote)
    expect(p.anchors.forwardEarningsHeuristic).toBeNull()
    expect(p.forwardEarningsAnchorRefusal).toMatch(reason)
    // The refusal must reach the NUMBER: mutations that put forward EPS × trailing
    // P/E, or × 18, back into the composite survived when only the text was checked.
    expect(p.bands!.fairValueMid).toBeCloseTo((p.dcf.scenarios.base!.valuePerShare + 90) / 2, 10)
    expect(p.bands!.methodology).toMatch(/median of 2 anchor\(s\) \(DCF base, as of today; analyst mean target, normally 12 months ahead\)/)
  })

  it('the refusal is a pure function of the three inputs, and 0 is neither a P/E nor an EPS', () => {
    expect(forwardEarningsAnchorRefusal(5, 0, 0)).toMatch(/no positive P\/E is available/)
    expect(forwardEarningsAnchorRefusal(5, -3, 25)).toMatch(/current price × forward EPS ÷ trailing EPS/)
    expect(forwardEarningsAnchorRefusal(0, 20, 25)).toMatch(/not positive/)
    expect(forwardEarningsAnchorRefusal(null, 20, 25)).toMatch(/reported no forward EPS/)
  })
})

describe('Q-146 / Q-176: when there is no composite, the payload says why', () => {
  it('the DCF below the price and the target above it: no band, no signal, no band score, and both estimates stay visible', () => {
    const p = build(summary(100, { fin: { targetMeanPrice: 115 } }), 100, equity(100))
    const why = 'the estimates fall on different sides of the price (above: analyst mean target, normally 12 months ahead; below: DCF base, as of today)'
    expect(p.bands).toEqual({
      fairValueMid: null, buyZoneHigh: null, sellZoneLow: null, oppositeSides: why,
      methodology: `No composite fair value: ${why}, so they are not averaged.`,
    })
    expect(p.signal).toBeNull()
    expect(p.researchScore.pillars[4]).toMatchObject({ score: null, state: 'not_meaningful', detail: `Not scored: ${why}.` })
    expect(p.researchScore.observedWeight).toBe(0.85)
    expect(p.anchors.dcfBase).toBeLessThan(100)
    expect(p.anchors.analystTarget).toBe(115)
  })

  it('the other way round names them the other way round', () => {
    const p = build(summary(100, { fin: { freeCashflow: 8e9 } }), 100, equity(100))
    expect(p.anchors.dcfBase).toBeGreaterThan(100)
    expect(p.bands!.oppositeSides).toBe('the estimates fall on different sides of the price (above: DCF base, as of today; below: analyst mean target, normally 12 months ahead)')
  })

  it.each([
    { missing: 'no positive cash flow', fin: { freeCashflow: -1e9 }, left: 'analyst mean target, normally 12 months ahead' },
    { missing: 'no analyst target', fin: { targetMeanPrice: undefined }, left: 'DCF base, as of today' },
  ])('$missing: one anchor is not a composite, so no band and no signal', ({ fin, left }) => {
    const p = build(summary(100, { fin }), 100, equity(100))
    expect(p.dcf.notApplicable).toBeNull() // not the DCF's own refusal
    expect(p.volatility.annualized).not.toBeNull() // nor volatility's
    expect(p.bands).toEqual({
      fairValueMid: null, buyZoneHigh: null, sellZoneLow: null, oppositeSides: null,
      methodology: `No band: a composite fair value needs at least 2 anchors, and 1 is available (${left}).`,
    })
    expect(p.signal).toBeNull()
    expect(p.researchScore.pillars[4]).toMatchObject({ score: null, state: 'missing' })
  })

  it('no estimate at all says none, and is still "no data", not opposite sides', () => {
    const p = build(summary(100, { fin: { freeCashflow: -1e9, targetMeanPrice: undefined } }), 100, equity(100))
    expect(p.bands!.methodology).toBe('No band: a composite fair value needs at least 2 anchors, and none is available.')
    expect(p.researchScore.pillars[4]).toMatchObject({ state: 'missing', detail: 'No valuation band was drawn — not scored.' })
  })
})

describe('Q-177: trailing P/E comes from the quote() row', () => {
  it('a profitable company: the reported multiple, and no gap', () => {
    const p = build(summary(100), 100, equity(100))
    expect(p.market.trailingPE).toBe(25)
    expect(p.trailingPEUnavailableReason).toBeNull()
  })

  it('defaultKeyStatistics.trailingPE is not read: Yahoo does not send it there', () => {
    const p = build(summary(100, { stats: { trailingPE: 25 } }), 100, { quoteType: 'EQUITY' })
    expect(p.market.trailingPE).toBeNull()
    expect(p.trailingPEUnavailableReason).toBe('not reported')
  })

  it.each([
    { name: 'no quote answer', row: null, value: null, gap: 'quote unavailable' },
    { name: 'negative EPS, no P/E (what Yahoo sends for a loss-maker)', row: { epsTrailingTwelveMonths: -2 }, value: null, gap: 'negative earnings' },
    { name: 'negative EPS beside a positive P/E: the loss wins', row: { epsTrailingTwelveMonths: -2, trailingPE: 30 }, value: null, gap: 'negative earnings' },
    { name: 'negative P/E with no EPS', row: { trailingPE: -7 }, value: null, gap: 'negative earnings' },
    { name: 'a P/E of 0', row: { trailingPE: 0, epsTrailingTwelveMonths: 2 }, value: null, gap: 'not reported' },
    { name: 'zero EPS and no P/E', row: { epsTrailingTwelveMonths: 0 }, value: null, gap: 'not reported' },
    { name: 'positive EPS and no P/E: not derived (currency unknown)', row: { epsTrailingTwelveMonths: 2 }, value: null, gap: 'not reported' },
    { name: 'a non-finite P/E', row: { trailingPE: Infinity }, value: null, gap: 'not reported' },
    { name: 'a string P/E', row: { trailingPE: '25' }, value: null, gap: 'not reported' },
    { name: 'a positive P/E', row: { trailingPE: 25, epsTrailingTwelveMonths: 4 }, value: 25, gap: null },
  ])('$name', ({ row, value, gap }) => {
    expect(readTrailingPe(row)).toEqual({ value, gap })
  })
})

describe('Q-177: what the Research Score does with a real trailing P/E', () => {
  const pillar = (p: ReturnType<typeof build>) => p.researchScore.pillars[0]

  it('with a forward P/E the value pillar is unchanged: the forward multiple still decides', () => {
    const withTtm = build(summary(100), 100, equity(100))
    const without = build(summary(100), 100, null)
    expect(pillar(withTtm)).toEqual(pillar(without))
    expect(withTtm.researchScore.total).toBe(without.researchScore.total)
  })

  it('a profitable company with no forward P/E is now scored on the trailing one', () => {
    const p = build(summary(100, { stats: { forwardEps: undefined, forwardPE: undefined } }), 100, equity(100))
    expect(pillar(p)).toMatchObject({ score: 55, state: 'observed', detail: 'Elevated multiple (trailing P/E 25.0).' })
  })

  it('a loss-maker with no forward P/E reads negative earnings, not "No P/E reported", and prints no multiple', () => {
    const p = build(summary(100, { stats: { forwardEps: undefined, forwardPE: undefined } }), 100, equity(100, -2))
    expect(pillar(p)).toMatchObject({
      score: null, state: 'not_meaningful', detail: 'Negative trailing earnings — P/E not meaningful; value pillar not scored.',
    })
  })

  it('a loss-maker with a positive forward P/E is still scored on it, and the detail says trailing earnings are negative', () => {
    const p = build(summary(100), 100, equity(100, -2))
    expect(pillar(p)).toMatchObject({ score: 55, state: 'observed' }) // forward P/E 20
    expect(pillar(p).detail).toMatch(/Trailing earnings negative; scored on the forward estimate\./)
  })

  it('a failed quote() is not "no P/E reported", and does not cost a company its forward-P/E score', () => {
    const none = build(summary(100, { stats: { forwardEps: undefined, forwardPE: undefined } }), 100, null)
    expect(pillar(none)).toMatchObject({ score: null, state: 'missing' })
    expect(pillar(none).detail).toBe('No usable forward P/E, and the trailing P/E is unavailable (the Yahoo quote did not load) — value pillar not scored.')
    expect(pillar(build(summary(100), 100, null)).score).toBe(55)
  })

  // An ETF carries momentum + relative strength = 40%. A trailing P/E on the
  // value pillar would add 20% and land exactly on the 60% floor, switching on
  // a 0-100 total for every fund, which researchScore.ts documents as refused by design.
  it.each(['ETF', 'MUTUALFUND', undefined])('quoteType %s: the P/E is shown but not scored, and no total appears', (quoteType) => {
    const p = build({ summaryProfile: { longName: 'Some Index Fund' } }, 100, { quoteType, trailingPE: 21, epsTrailingTwelveMonths: 5 })
    expect(p.market.trailingPE).toBe(21)
    expect(pillar(p)).toMatchObject({ score: null, state: 'not_meaningful' })
    expect(pillar(p).detail).toMatch(/not scored/)
    expect(pillar(p).detail).not.toMatch(/No P\/E reported/)
    expect(p.researchScore.observedWeight).toBe(0.4)
    expect(p.researchScore.total).toBeNull()
  })

  it('the score input: a gap beside a usable forward P/E changes nothing but the loss note', () => {
    const NULLS: ResearchScoreInput = {
      trailingPE: null, forwardPE: null, debtToEquity: null, returnOnEquity: null, profitMargin: null,
      rsi14: null, trendScore: null, pctB: null, excessVsSpy60d: null, bandPosition: null,
    }
    const v = (over: Partial<ResearchScoreInput>) => computeResearchScore({ ...NULLS, ...over }).pillars[0]
    expect(v({ forwardPE: 15, trailingPEGap: 'quote unavailable' }).detail).toBe('Moderate multiple (forward P/E 15.0).')
    expect(v({ forwardPE: 15, trailingPEGap: 'not a single company' }).detail).toBe('Moderate multiple (forward P/E 15.0).')
    expect(v({ forwardPE: 0, trailingPEGap: 'negative earnings' }).detail)
      .toBe('Negative trailing earnings — P/E not meaningful; value pillar not scored. The forward P/E of 0 is not a valid multiple and is ignored.')
    for (const trailingPEGap of ['not a single company', 'quote unavailable'] as const) {
      expect(v({ forwardPE: 0, trailingPEGap }).detail).toContain('The forward P/E of 0 is not a valid multiple and is ignored.')
    }
    // Known gap, not endorsed (Q-194): with zero EPS a P/E is undefined, yet Yahoo's figure is shown.
    expect(readTrailingPe({ trailingPE: 20, epsTrailingTwelveMonths: 0 })).toEqual({ value: 20, gap: null })
    expect(v({ trailingPEGap: 'not reported' }).detail).toBe('No P/E reported (forward or trailing) — value pillar not scored.')
  })
})
