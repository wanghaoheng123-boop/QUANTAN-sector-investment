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

const of = (day: string, percent = 1) => ({ date: new Date(`${day}T13:30Z`), amount: bars.at(-1)!.close * percent / 100 })
const GAP = 'Either its list lacks payouts, or a higher one was announced.'

it.each([
  ['four quarters and a special one', ['2026-01-05', '2026-04-06', '2026-07-06', '2026-08-03', '2026-10-05'], 'Paid out from 2026-01-05 to 2026-10-05: 5.00% of the latest close (5 payouts)'],
  ['one', ['2026-05-04'], 'Paid out on 2026-05-04: 1.00% of the latest close'],
  ['none', [], 'Paid out: none listed<'],
  ['only long ago', ['2024-03-04', '2025-03-03'], 'Paid out: none listed since 2025-03-03'],
])('what was paid in a year, and from when to when: %s', async (_name, days, printed) => {
  dividends = days.map((day) => of(day))
  const html = await page({})
  expect(html).toContain(printed)
  expect(html.includes('Counts every payout that Yahoo lists')).toBe(printed.includes('%'))
  expect(html).not.toContain(GAP)
})

// Yahoo's list of payouts ended in 2025 for 17 New York receipts that pay, and its own yield did not.
it.each([
  ['far above the list', ['2026-01-05', '2026-07-06'], 2.6, true],
  ['about the same', ['2026-01-05', '2026-07-06'], 2.4, false],
  ['far below the list, as for a fund that sells options', ['2026-01-05', '2026-07-06'], 0.1, false],
  ['a yield, and the list has ended', ['2025-03-03'], 2.81, true],
  ['no yield and no payouts', [], 0, false],
])("Yahoo's own yield is %s", async (_name, days, dividendYield, named) => {
  dividends = days.map((day) => of(day))
  const html = await page({ dividendYield })
  expect(html.includes(`Yahoo itself gives a yield of ${dividendYield.toFixed(2)}%. ${GAP}`)).toBe(named)
  expect(html.includes('Yahoo itself')).toBe(named)
})

it('a share without a price for weeks gets no percentage of it', async () => {
  dividends = [of('2026-10-05', 5800)]
  vi.setSystemTime(new Date('2026-11-10T12:00Z'))
  expect(await page({ dividendYield: 3 })).toContain('Paid out on 2026-10-05')
  vi.setSystemTime(new Date('2026-11-12T12:00Z'))
  const html = await page({ dividendYield: 3 })
  expect(html).toContain('Paid out: no price since 2026-10-27')
  expect(html).not.toMatch(/5,?800|Yahoo itself|Counts every payout/)
})
