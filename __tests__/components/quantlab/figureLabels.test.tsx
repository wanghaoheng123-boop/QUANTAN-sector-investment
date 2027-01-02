/** Q-307 — a label says what its figure is: whose currency, which months, and the unit of a volume. Every number is invented. */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SummaryTab } from '@/components/stock/quantlab/tabs/SummaryTab'
import { TechnicalsTab } from '@/components/stock/quantlab/tabs/TechnicalsTab'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const noop = () => {}
const closes = Array.from({ length: 320 }, (_, i) => 102 + i * 0.2 + Math.sin(i * 0.7))
const dates = closes.map((_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86400_000).toISOString().slice(0, 10))

/** A share priced in dollars whose company reports in `currency`. */
const payload = (currency?: unknown) => buildFundamentalsPayload('X', {
  summaryProfile: { sector: 'Technology', industry: 'Software' },
  financialData: { revenueGrowth: 0.07, earningsGrowth: 0.11, profitMargin: 0.2, financialCurrency: 'TWD' },
  earningsHistory: { history: [{ period: '-1q', quarter: new Date('2026-09-30'), epsActual: 8.25, epsEstimate: 7.5, currency }] },
}, closes, dates, closes.map((c) => ({ open: c, high: c * 1.01, low: c * 0.99, close: c })), [], [], 163.25, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }, 'USD', { running: false, endsWithNewYork: true }, { quoteType: 'EQUITY' }) as unknown as QuantLabPayload

const words = (e: React.ReactElement) => renderToStaticMarkup(e).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const summary = (data: QuantLabPayload) => words(<SummaryTab data={data} summaryOpen={false} setSummaryOpen={noop} />)
const technicals = (adv: object | null, kelly = { p: 0.5, win: 1, loss: 1 }) => words(
  <TechnicalsTab data={payload()} adv={adv as never} advLoading={false} kellyP={kelly.p} setKellyP={noop} kellyWin={kelly.win} setKellyWin={noop} kellyLoss={kelly.loss} setKellyLoss={noop} />)

describe('earnings per share', () => {
  // Yahoo states the currency on the row: neither that of the price nor always that of the company's accounts.
  it('have the currency of their own row', () => {
    expect(summary(payload('CNY'))).toContain(' EPS act / est (CNY) 8.25 / 7.50 ')
  })
  it.each([undefined, '', 5])('without one (%j) name none', (currency) => {
    expect(summary(payload(currency))).toContain(' EPS act / est 8.25 / 7.50 ')
  })
})

// Yahoo's figure is the latest quarter, and for a company that reports twice a year the latest half (VOD.L, MC.PA, 2027-01-02).
it('growth is the latest period against the same one a year before, margins are twelve months', () => {
  const t = summary(payload())
  expect(t).toContain(' Rev. growth (YoY) 7.0')
  expect(t).toContain(' EPS growth (YoY) 11.0')
  expect(t).toContain(' Margins and ROE cover the last 12 months. Growth compares the latest reported period with the same one a year before: a quarter, or a half year if the company reports twice a year. ')
})

it.each([['shares', ' Avg vol 3m: 12.00M shares '], ['USD', ' Avg vol 3m: 12.00M USD '], ['contracts', ' Avg vol 3m: 12.00M contracts '], [null, ' Avg vol 3m: 12.00M ']])('an average volume in %s', (volumeUnit, shown) => {
  expect(technicals({ avgVolume3m: 12e6, volumeUnit })).toContain(shown)
})

it('the Kelly fraction is what an average loss costs', () => {
  // p 0.5, win 2, loss 1: full Kelly 0.5 - 0.5 / 2 = 25%, half 12.5%.
  expect(technicals(null, { p: 0.5, win: 2, loss: 1 })).toContain('12.50% of bankroll lost in an average loss')
})
