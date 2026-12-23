/**
 * Q-162 — the Research Score and the band refusal are RENDERED fail-closed.
 *
 * Before Q-162 the Summary tab printed `Math.round(total)` unconditionally: 50
 * for a payload with no inputs at all, 54 or 55 for an ETF with three of five
 * pillars imputed, and a negative P/E card read "P/E unavailable — neutral value
 * pillar" at 50. A failed chart fetch drew buy/sell zones on a constant 22%
 * volatility. Every payload here comes from the real `buildFundamentalsPayload`,
 * so the path from the builder to the screen is the one under test (the same
 * pattern as dcfRefusalRender.test.tsx).
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload, type QuoteEarningsRow } from '@/lib/quant/buildFundamentalsPayload'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import { fmtDebtToEquity } from '@/components/stock/quantlab/formatters'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }

/** __SYNTHETIC__ fixture: a deterministic daily series. */
function series(n: number, rate = 0.0015) {
  const closes: number[] = []
  const dates: string[] = []
  let level = 100
  for (let i = 0; i < n; i++) {
    level *= 1 + rate + Math.sin(i * 0.7) * 0.004
    closes.push(level)
    dates.push(new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  }
  return { closes, dates, ohlc: closes.map((c) => ({ open: c, high: c + 0.4, low: c - 0.4, close: c })) }
}

/** __SYNTHETIC__ fixture: an operating company with every module the score reads. Priced at 146, below both the DCF (146.54) and the target (180). */
const RICH = {
  summaryProfile: { longName: 'X Corp', sector: 'Technology', industry: 'Software' },
  financialData: { freeCashflow: 8e9, targetMeanPrice: 180, returnOnEquity: 0.2, profitMargins: 0.2, debtToEquity: 50 },
  defaultKeyStatistics: { sharesOutstanding: 1e9, forwardEps: 8, forwardPE: 20 },
}
/** __SYNTHETIC__ fixture: the quote() fields (Q-177: trailing P/E is on the quote, not in defaultKeyStatistics). */
const RICH_QUOTE: QuoteEarningsRow = { quoteType: 'EQUITY', trailingPE: 22, epsTrailingTwelveMonths: 150 / 22 }

function build(summary: Record<string, unknown>, closes: number[], withHistory = true, quote: QuoteEarningsRow | null = RICH_QUOTE, price = 146): QuantLabPayload {
  const s = series(closes.length)
  const spy = series(320, 0.0008)
  const p = buildFundamentalsPayload(
    'X', summary, closes, s.dates, s.ohlc, withHistory ? spy.closes : [], withHistory ? spy.dates : [], price, Q, null, quote,
  )
  // Typed assignments, so `tsc` checks the builder's fields against the client
  // type the tab renders (the tests elsewhere cast through `unknown`, which
  // would hide drift between the two).
  const researchScore: NonNullable<QuantLabPayload['researchScore']> = p.researchScore
  const volatility: QuantLabPayload['volatility'] = p.volatility
  const bands: QuantLabPayload['bands'] = p.bands
  return { ...(p as unknown as QuantLabPayload), researchScore, volatility, bands }
}

const noop = () => {}
const render = (data: QuantLabPayload) => renderToStaticMarkup(<SummaryTab data={data} summaryOpen={false} setSummaryOpen={noop} />)

/** The research-score card only, so text elsewhere on the tab cannot satisfy an assertion. */
function scoreCard(html: string): string {
  const start = html.indexOf('data-testid="research-score"')
  const end = html.indexOf('Quality &amp; leverage')
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return html.slice(start, end)
}

const TOTAL_DASH = /data-testid="research-score-total"[^>]*>—</

describe('Q-162 — the Summary tab renders a missing total as "—" with its reason', () => {
  it('A1: a payload with no score inputs at all renders "—" and the reason, not 50', () => {
    const data = build({}, [], false, null)
    expect(data.researchScore?.total).toBeNull()
    const card = scoreCard(render(data))
    expect(card).toMatch(TOTAL_DASH)
    expect(card).toMatch(/data-testid="research-score-unavailable"[^>]*>0 of 5 pillars have a score, carrying 0% of the declared weight; a total needs at least 60%/)
    expect(card).not.toMatch(/>50</)
    // Every pillar card shows a dash, not a number.
    expect(card.match(/data-testid="research-pillar-score"[^>]*>—</g)).toHaveLength(5)
    // The reading guide for a number does not apply to a missing one.
    expect(card).not.toMatch(/Above ~65/)
  })

  it('A2: an ETF-like payload (no P/E, no quality fields, no band) renders "—", naming the missing pillars', () => {
    const data = build({ summaryProfile: { longName: 'Some Index ETF' } }, series(320).closes, true, { quoteType: 'ETF' })
    expect(data.researchScore?.observedWeight).toBe(0.4)
    const card = scoreCard(render(data))
    expect(card).toMatch(TOTAL_DASH)
    expect(card).toMatch(/2 of 5 pillars have a score, carrying 40% of the declared weight/)
    expect(card).toMatch(/Value \(multiples heuristic\): no data/)
    expect(card).toMatch(/Valuation band fit: no data/)
  })

  it('A3: a negative P/E renders its own state, never "unavailable", and the rest still blends', () => {
    const neg = {
      ...RICH,
      defaultKeyStatistics: { ...RICH.defaultKeyStatistics, forwardEps: -1, forwardPE: -8 },
    }
    const data = build(neg, series(320).closes, true, { quoteType: 'EQUITY', epsTrailingTwelveMonths: -30 })
    const card = scoreCard(render(data))
    expect(card).toMatch(/Negative forward EPS estimate — P\/E not meaningful/)
    expect(card).not.toMatch(/unavailable/i)
    expect(card).not.toMatch(TOTAL_DASH) // four pillars carry 80%, so a total exists...
    expect(card).toMatch(/data-testid="research-score-coverage"[^>]*>Based on 4 of 5 pillars \(80% of the declared weight\), rescaled/) // ...and says so
  })

  it('A5: the weights line says heuristic and not backtested', () => {
    const card = scoreCard(render(build(RICH, series(320).closes)))
    expect(card).toMatch(/heuristic weights, not backtested/)
  })

  it('a complete payload renders a number and no coverage caption or refusal', () => {
    const card = scoreCard(render(build(RICH, series(320).closes)))
    expect(card).toMatch(/data-testid="research-score-total"[^>]*>\d{1,3}</)
    expect(card).not.toContain('research-score-coverage')
    expect(card).not.toContain('research-score-unavailable')
  })

  // MIGRATION NOTE (Q-176): the test above ran at 150, between the two estimates, on a composite that is now refused.
  it('Q-176: the same company priced between its estimates says they fall on different sides, on the pillar card and in the coverage caption', () => {
    const card = scoreCard(render(build(RICH, series(320).closes, true, RICH_QUOTE, 150)))
    expect(card).toMatch(/data-testid="research-score-coverage"[^>]*>Based on 4 of 5 pillars \(85% of the declared weight\), rescaled/)
    expect(card).toContain('Not scored: the estimates fall on different sides of the price (above: analyst mean target, normally 12 months ahead; below: DCF base, as of today).')
    expect(card).not.toMatch(/No valuation band was drawn/)
  })
})

describe('Q-162 / DV-10b — a failed chart fetch renders a refused band, not zones on 22%', () => {
  const html = render(build(RICH, []))

  it('A6: the band panel says why there is no band — volatility, not "not enough anchors"', () => {
    expect(html).toMatch(/data-testid="bands-refused-volatility"[^>]*>No band: Volatility could not be measured: 0 usable daily closes, and at least 8 are needed/)
    expect(html).not.toMatch(/Not enough anchors/)
    expect(html).not.toMatch(/buy-zone ceiling/)
    // Accountant gate F2: was `not.toMatch(/22\.0%/)`, which a band drawn on the
    // 0.20 default ("~20.0%") passes. No band methodology renders at all.
    expect(html).not.toMatch(/Margin of safety scales with annualized vol/)
  })

  it('A6: the volatility tile renders "—" with its reason, not 22.00%', () => {
    expect(html).toMatch(/Vol \(ann\.\)<\/div><div[^>]*>—<\/div>/)
    expect(html).toMatch(/data-testid="volatility-unavailable"[^>]*>Vol \(ann\.\): Volatility could not be measured: 0 usable daily closes/)
  })

  it('A6: a DCF refusal keeps precedence in the band panel, and the volatility reason still renders on the tile', () => {
    const bank = build({ ...RICH, summaryProfile: { longName: 'Bank', sector: 'Financial Services', industry: 'Banks - Regional' } }, [])
    const h = render(bank)
    expect(h).toContain('data-testid="bands-refused"')
    expect(h).not.toContain('bands-refused-volatility')
    expect(h).toMatch(/data-testid="volatility-unavailable"[^>]*>Vol \(ann\.\): Volatility could not be measured/)
  })

  it('a measured volatility renders no volatility refusal', () => {
    expect(render(build(RICH, series(320).closes))).not.toContain('volatility-unavailable')
  })
})

describe('Q-162 accountant gate F1 — the screen never shows a band beside "could not be measured"', () => {
  it('F1: closes whose return overflows, sent over the WIRE, render the volatility refusal and no band (was a band at ~20.0%)', () => {
    const closes = [5e-324, 1e10, 100, 101, 102, 103, 104, 105, 106]
    const s = series(closes.length)
    const p = buildFundamentalsPayload('X', RICH, closes, s.dates, s.ohlc, [], [], 150, Q)
    const wire = JSON.parse(JSON.stringify(p)) as QuantLabPayload // what the client receives
    const h = render(wire)
    expect(h).toMatch(/data-testid="bands-refused-volatility"[^>]*>No band: Volatility could not be measured: two consecutive closes in the history give a non-finite daily return/)
    expect(h).toMatch(/data-testid="volatility-unavailable"[^>]*>Vol \(ann\.\): Volatility could not be measured: two consecutive closes/)
    expect(h).not.toMatch(/buy-zone ceiling/)
    expect(h).not.toMatch(/Margin of safety scales with annualized vol/)
  })

  it('defence in depth: a payload carrying bands but no volatility does not draw the band', () => {
    const good = build(RICH, series(320).closes)
    const inconsistent: QuantLabPayload = { ...good, volatility: { annualized: null, sampleDays: 9, unavailableReason: null } }
    const h = render(inconsistent)
    expect(h).toContain('data-testid="bands-refused-volatility"')
    expect(h).not.toMatch(/buy-zone ceiling/)
    expect(h).not.toMatch(/Margin of safety scales with annualized vol/)
  })
})

describe('Q-175: the Debt/Eq tile renders a ratio, and negative equity as a dash with its reason', () => {
  it('Yahoo 50 (percent) renders 0.500x, not 50.00', () => {
    const html = render(build(RICH, series(320).closes))
    expect(html).toContain('>0.500x<')
    expect(html).not.toContain('>50.00<')
  })

  it('negative book equity renders a dash with the reason, never a number', () => {
    const html = render(build({ ...RICH, financialData: { ...RICH.financialData, debtToEquity: -120 } }, series(320).closes))
    expect(html).toContain('>— (neg. book equity)<')
    expect(html).not.toContain('-1.20')
    expect(html).not.toContain('-120')
  })

  it('a figure that fails the balance-sheet unit check renders a dash with that reason (red-team R1)', () => {
    const html = render(build({
      ...RICH,
      financialData: { ...RICH.financialData, debtToEquity: 0.6, totalDebt: 30e9 },
      defaultKeyStatistics: { ...RICH.defaultKeyStatistics, bookValue: 50 },
    }, series(320).closes))
    expect(html).toContain('>— (unit check failed)<')
  })
})

describe('Q-175 red-team R9: the tile shows enough digits to place a value against the rubric thresholds', () => {
  it('0.499x and 0.501x (either side of 0.5) and 2.001x (just over 2) are distinguishable; a trace is not 0', () => {
    expect(fmtDebtToEquity(0.499)).toBe('0.499x')
    expect(fmtDebtToEquity(0.501)).toBe('0.501x')
    expect(fmtDebtToEquity(2.001)).toBe('2.001x')
    expect(fmtDebtToEquity(0.0004)).toBe('<0.001x')
    expect(fmtDebtToEquity(0)).toBe('0x')
    expect(fmtDebtToEquity(null)).toBe('—')
    expect(fmtDebtToEquity(null, 'debt/equity unit check failed')).toBe('— (unit check failed)')
  })
})
