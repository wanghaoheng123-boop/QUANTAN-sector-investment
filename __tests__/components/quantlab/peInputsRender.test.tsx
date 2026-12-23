/**
 * Q-176 + Q-177 — the refused anchor, the missing composite and the trailing
 * P/E are RENDERED. Every payload comes from the real `buildFundamentalsPayload`
 * (the pattern of dcfRefusalRender.test.tsx), so builder to screen is under test.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildFundamentalsPayload, type QuoteEarningsRow } from '@/lib/quant/buildFundamentalsPayload'
import { fmtPe } from '@/components/stock/quantlab/formatters'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import { ValuationTab } from '@/components/stock/quantlab/tabs/ValuationTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }

/** __SYNTHETIC__ fixture: a deterministic daily series. */
function series(n: number) {
  const closes: number[] = []
  let level = 100
  for (let i = 0; i < n; i++) {
    level *= 1 + 0.0015 + Math.sin(i * 0.7) * 0.004
    closes.push(level)
  }
  const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))
  return { closes, dates, ohlc: closes.map((c) => ({ open: c, high: c + 0.4, low: c - 0.4, close: c })) }
}

/** __SYNTHETIC__ fixture: price 150, forward EPS 8, forward P/E = price / forward EPS. */
function payload(quote: QuoteEarningsRow | null, over: { fin?: Record<string, unknown>; stats?: Record<string, unknown>; price?: number | null } = {}): QuantLabPayload {
  const { closes, dates, ohlc } = series(320)
  const p = buildFundamentalsPayload('X', {
    summaryProfile: { longName: 'X Corp', sector: 'Technology', industry: 'Software' },
    financialData: { freeCashflow: 8e9, targetMeanPrice: 180, ...over.fin },
    defaultKeyStatistics: { sharesOutstanding: 1e9, forwardEps: 8, forwardPE: 18.75, ...over.stats },
  }, closes, dates, ohlc, closes, dates, over.price === undefined ? 150 : over.price, Q, null, quote)
  // Typed assignments, so `tsc` checks the builder against the client type.
  const trailingPEUnavailableReason: QuantLabPayload['trailingPEUnavailableReason'] = p.trailingPEUnavailableReason
  const forwardEarningsAnchorRefusal: QuantLabPayload['forwardEarningsAnchorRefusal'] = p.forwardEarningsAnchorRefusal
  return { ...(p as unknown as QuantLabPayload), trailingPEUnavailableReason, forwardEarningsAnchorRefusal }
}

const noop = () => {}
const summary = (data: QuantLabPayload) => renderToStaticMarkup(<SummaryTab data={data} summaryOpen={false} setSummaryOpen={noop} />)
const valuation = (data: QuantLabPayload) => renderToStaticMarkup(
  <ValuationTab data={data} wacc={0.09} setWacc={noop} tg={0.025} setTg={noop} gBear={0.02} setGBear={noop}
    gBase={0.06} setGBase={noop} gBull={0.1} setGBull={noop} buildQuery={() => ''} fetchPayload={async () => {}} />,
)
const tile = (html: string, label: string) => new RegExp(`${label}</div><div[^>]*>([^<]*)</div>`).exec(html)?.[1]

const EQUITY = { quoteType: 'EQUITY', trailingPE: 25, epsTrailingTwelveMonths: 6 }
const LOSS = { quoteType: 'EQUITY', epsTrailingTwelveMonths: -3 }

describe('Trailing P/E tile', () => {
  it.each([
    { name: 'profitable', quote: EQUITY, text: '25.0' },
    { name: 'loss-maker', quote: LOSS, text: '— (negative earnings)' },
    { name: 'quote failed', quote: null, text: '— (quote unavailable)' },
    { name: 'nothing reported', quote: { quoteType: 'EQUITY' }, text: '— (not reported)' },
  ])('$name: $text', ({ quote, text }) => {
    expect(tile(summary(payload(quote)), 'Trailing P/E')).toBe(text)
  })

  it('a loss-maker shows no negative multiple on either P/E tile', () => {
    const html = summary(payload(LOSS, { stats: { forwardEps: -2, forwardPE: -75 } }))
    expect(tile(html, 'Trailing P/E')).toBe('— (negative earnings)')
    expect(tile(html, 'Forward P/E')).toBe('— (negative EPS estimate)')
  })

  it('fmtPe prints only a positive, finite multiple', () => {
    expect(fmtPe(18.75)).toBe('18.8')
    expect(fmtPe(-8)).toBe('— (negative EPS estimate)')
    for (const x of [0, null, undefined, NaN, Infinity]) expect(fmtPe(x)).toBe('—')
  })
})

describe('Valuation tab: the forward-earnings anchor is refused in words', () => {
  it('shows a dash and the reason, not the price dressed as an estimate', () => {
    const html = valuation(payload(EQUITY))
    expect(html).toMatch(/data-testid="forward-anchor-refused"[^>]*>Not used in the composite: forward P\/E is the price divided by forward EPS/)
    expect(html).not.toMatch(/\$150\.00/)
  })
})

describe('Q-176: estimates on opposite sides of the price', () => {
  // Price 150, DCF 146.54, target 180.
  const REASON = 'No composite fair value: the estimates fall on different sides of the price (above: analyst mean target, normally 12 months ahead; below: DCF base, as of today), so they are not averaged.'
  const data = payload(EQUITY)

  it('Summary: the reason replaces the fair value, the zones and the label', () => {
    const html = summary(data)
    expect(html).toContain(`data-testid="bands-refused-anchors">${REASON}`)
    expect(html).not.toMatch(/buy-zone ceiling|Inside neutral band|Below buy-zone|Above sell-zone|Margin of safety/)
  })

  it('Summary: says the earnings basis is not known, and compares the two P/Es only when both are shown', () => {
    const basis = (d: QuantLabPayload) => /data-testid="pe-basis"[^>]*>([^<]*)</.exec(summary(d))?.[1]
    const one = 'This page cannot tell which earnings basis Yahoo uses for its P/E figures.'
    expect(basis(data)).toBe(`${one} Trailing and forward may use different ones, so the gap between them is not a growth forecast.`)
    expect(basis(payload(LOSS))).toBe(one)
    expect(basis(payload(EQUITY, { stats: { forwardEps: -2, forwardPE: -75 } }))).toBe(one)
    expect(basis(payload(LOSS, { stats: { forwardEps: -2, forwardPE: -75 } }))).toBeUndefined()
  })

  it('Valuation: the same reason, with each estimate still on its own tile', () => {
    const html = valuation(data)
    expect(html).toContain(`data-testid="composite-refused">${REASON}`)
    expect(html).toMatch(/DCF base anchor<\/div><div[^>]*>\$146\.54</)
    expect(html).toMatch(/Analyst mean target<\/div><div[^>]*>\$180\.00</)
  })

  it('Valuation: too few anchors is said there too, and nothing is said when there is a composite', () => {
    expect(valuation(payload(EQUITY, { fin: { freeCashflow: -1e9 } }))).toMatch(/data-testid="composite-refused"[^>]*>No band: a composite fair value needs at least 2 anchors/)
    expect(valuation(payload(EQUITY, { price: 146 }))).not.toContain('composite-refused')
  })

  it('a negative forward P/E prints no negative multiple anywhere on the Summary tab', () => {
    const html = summary(payload(EQUITY, { stats: { forwardEps: -2, forwardPE: -75 } }))
    expect(html).toContain('Negative forward EPS estimate — P/E not meaningful; value pillar not scored.')
    expect(html).not.toMatch(/-75/)
  })
})

describe('Summary tab: too few anchors', () => {
  it('says how many are needed and which one is left', () => {
    const html = summary(payload(EQUITY, { fin: { freeCashflow: -1e9 } }))
    expect(html).toMatch(/data-testid="bands-refused-anchors"[^>]*>No band: a composite fair value needs at least 2 anchors, and 1 is available \(analyst mean target, normally 12 months ahead\)\./)
    expect(html).not.toMatch(/buy-zone ceiling/)
  })

  it('with no price it says that, not "not enough anchors"', () => {
    const html = summary(payload(null, { price: null }))
    expect(html).toMatch(/data-testid="bands-refused-anchors"[^>]*>No band: the current price is unavailable\./)
  })
})
