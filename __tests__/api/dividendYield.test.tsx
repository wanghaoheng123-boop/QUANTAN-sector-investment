/**
 * Q-311 — the page said 0.5% for SPYI, which had paid out 12.6%: Yahoo's own yield leaves out most of what
 * option-income funds pay, and half of it for HSBA.L. So the payouts of a year count. Yahoo's quote says 0 for
 * the volume of a currency or a mutual fund, which have none (Q-214). Every number is invented.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { TechnicalsTab } from '@/components/stock/quantlab/tabs/TechnicalsTab'
import type { QuantLabPayload } from '@/components/stock/quantlab/types'

const { quoteMock } = vi.hoisted(() => ({ quoteMock: vi.fn() }))
const bars = Array.from({ length: 300 }, (_, i) => {
  const close = 100 + i + Math.sin(i) * 3
  return { date: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000), open: close, high: close + 1, low: close - 1, close, volume: 1000 }
})
let dividends: { date: Date; amount: number }[] = []
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; chart = async () => ({ quotes: bars, meta: {}, events: { dividends } }) } }))

/** The bars end on 27 October. */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-28T12:00Z') }) })
afterEach(() => { vi.useRealTimers(); dividends = [] })

const noop = () => {}

it.each([
  [{ averageDailyVolume3Month: 2_500_000 }, 'Avg vol 3m: 2.50M'], [{ averageDailyVolume3Month: 0 }, 'Avg vol 3m: —'],
  [{ averageDailyVolume3Month: 2_500_000, quoteType: 'CRYPTOCURRENCY', currency: 'EUR' }, 'Avg vol 3m: 2.50M EUR'], [{}, 'Avg vol 3m: —'],
])('Yahoo\'s %j is printed as %s', async (quote, printed) => {
  expect(await page(quote)).toContain(printed)
})

async function page(quote: object): Promise<string> {
  quoteMock.mockResolvedValue({ symbol: 'X', ...quote })
  const { GET } = await import('@/app/api/analytics/[ticker]/route')
  const res = await GET(new Request('http://localhost/api/analytics/X'), { params: Promise.resolve({ ticker: 'X' }) })
  const adv = await res.json()

  const closes = bars.map((b) => b.close)
  const dates = bars.map((b) => b.date.toISOString().slice(0, 10))
  const data = buildFundamentalsPayload('X', {}, closes, dates, bars, closes, dates, 150, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }) as unknown as QuantLabPayload
  return renderToStaticMarkup(<TechnicalsTab data={data} adv={adv} advLoading={false} kellyP={0.5} setKellyP={noop} kellyWin={1} setKellyWin={noop} kellyLoss={1} setKellyLoss={noop} />)
}

it.each([
  ['four quarters and a special one', ['2026-01-05', '2026-04-06', '2026-07-06', '2026-08-03', '2026-10-05'], 'Paid out in 12 months: 5.00% of the price (5 payouts)'],
  ['one', ['2026-05-04'], 'Paid out in 12 months: 1.00% of the price (1 payout)'],
  ['none', [], 'Paid out in 12 months: none known'],
  ['only long ago', ['2025-03-03'], 'Paid out in 12 months: none known'],
])('what was paid in a year, whatever Yahoo calls the yield: %s', async (_name, days, printed) => {
  dividends = days.map((day) => ({ date: new Date(`${day}T13:30Z`), amount: bars.at(-1)!.close / 100 }))
  expect(await page({ dividendYield: 0.5 })).toContain(printed)
})
