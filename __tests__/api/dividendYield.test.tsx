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
let own: { date: Date; close: number | null }[] = bars
let meta: object = {}
vi.mock('yahoo-finance2', () => ({ default: class { quote = quoteMock; search = async () => ({}); chart = async (symbol: string, { period1, interval }: { period1: Date; interval: string }) =>
  symbol === 'SPY' || interval !== '1d' ? { quotes: bars, meta: {} } : { quotes: own, meta, events: { dividends: dividends.filter(({ date }) => date >= period1) } } } }))

/** The bars end on 27 October. */
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-28T12:00Z') }) })
afterEach(() => { vi.useRealTimers(); dividends = []; own = bars; meta = {} })

const noop = () => {}

it.each([
  [{ averageDailyVolume3Month: 2_500_000 }, 'Avg vol 3m: 2.50M'], [{ averageDailyVolume3Month: 0 }, 'Avg vol 3m: —'],
  [{ averageDailyVolume3Month: 2_500_000, quoteType: 'CRYPTOCURRENCY', currency: 'EUR' }, 'Avg vol 3m: 2.50M EUR'], [{}, 'Avg vol 3m: —'],
])('Yahoo\'s %j is printed as %s', async (quote, printed) => {
  expect(await page(quote)).toContain(printed)
})

async function page(quote: object | null): Promise<string> {
  if (quote) quoteMock.mockResolvedValue({ symbol: 'X', ...quote })
  else quoteMock.mockRejectedValue(new Error('no answer'))
  const { GET } = await import('@/app/api/analytics/[ticker]/route')
  const res = await GET(new Request('http://localhost/api/analytics/X'), { params: Promise.resolve({ ticker: 'X' }) })
  expect(res.status).toBe(200)
  const adv = await res.json()

  const closes = bars.map((b) => b.close)
  const dates = bars.map((b) => b.date.toISOString().slice(0, 10))
  const data = buildFundamentalsPayload('X', {}, closes, dates, bars, closes, dates, 150, { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }) as unknown as QuantLabPayload
  return renderToStaticMarkup(<TechnicalsTab data={data} adv={adv} advLoading={false} kellyP={0.5} setKellyP={noop} kellyWin={1} setKellyWin={noop} kellyLoss={1} setKellyLoss={noop} />)
}

const of = (day: string, percent = 1) => ({ date: new Date(`${day}T13:30Z`), amount: bars.at(-1)!.close * percent / 100 })
const GAP = 'It can rest on the newest payout alone or be out of date, and the list can lack payouts.'

it.each([
  ['four quarters and a special one, in any order', ['2026-04-06', '2026-10-05', '2026-01-05', '2026-08-03', '2026-07-06'], 'Payouts: 5.00% of the latest price, on 5 ex-dividend days from 2026-01-05 to 2026-10-05'],
  ['one', ['2026-05-04'], 'Payouts: 1.00% of the latest price, ex-dividend day 2026-05-04'],
  ['two on one day', ['2026-05-04', '2026-05-04'], 'Payouts: 2.00% of the latest price, ex-dividend day 2026-05-04'],
  ['none', [], 'Payouts: none listed in 5 years<'],
  ['only long ago, in any order', ['2025-03-03', '2024-03-04'], 'Payouts: no ex-dividend day listed since 2025-03-03'],
])('the payouts of a year, and their days: %s', async (_name, days, printed) => {
  dividends = days.map((day) => of(day))
  const html = await page({})
  expect(html).toContain(printed)
  expect(html.includes('Counts what Yahoo lists for the year up to the newest ex-dividend day')).toBe(printed.includes('%'))
  expect(html).not.toMatch(/Yahoo itself|could not be loaded/)
})

// Q-313 — the brief of the fund names the same figure, from fewer bars.
it.each([
  ['four quarters', ['2025-10-06', '2026-01-05', '2026-04-06', '2026-07-06', '2026-10-05'], 'on 4 ex-dividend days from 2026-01-05 to 2026-10-05'],
  ['the oldest day that can count', ['2025-10-04'], 'ex-dividend day 2025-10-04'],
  ['an ex-dividend day whose row has no close yet', ['2026-07-28', '2026-10-27'], 'on 2 ex-dividend days from 2026-07-28 to 2026-10-27'],
])('the brief of a sector says the same as the page of its fund: %s', async (name, days, printed) => {
  dividends = days.map((day) => of(day, 1.5))
  if (name.endsWith('yet')) {
    own = bars.map((bar, i) => (i === bars.length - 1 ? { ...bar, close: null } : bar))
    meta = { regularMarketPrice: bars.at(-1)!.close, regularMarketTime: new Date('2026-10-27T20:00Z') }
  }
  quoteMock.mockResolvedValue([])
  const { buildSectorBrief } = await import('@/lib/briefs/sectorBrief')
  const brief = await buildSectorBrief('technology')
  expect(brief?.paidOut?.to).toBe(days.at(-1))
  expect(await page({})).toContain(`Payouts: ${(brief!.paidOut!.ofPrice * 100).toFixed(2)}% of the latest price, ${printed}`)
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

it('without an answer about the yield the page says that a gap would not show', async () => {
  dividends = [of('2025-03-03')]
  const html = await page(null)
  expect(html).toContain('Payouts: no ex-dividend day listed since 2025-03-03')
  expect(html).toContain('yield of Yahoo could not be loaded, so a gap in its list of payouts would not show here.')
})

it('payouts above the price itself give no percentage', async () => {
  dividends = [of('2026-07-06', 60), of('2026-10-05', 39)]
  expect(await page({})).toContain('Payouts: 99.00% of the latest price, on 2 ex-dividend days')
  dividends = [of('2026-07-06', 60), of('2026-10-05', 41)]
  const html = await page({})
  expect(html).toContain('Payouts: more than the latest price itself, on 2 ex-dividend days from 2026-07-06 to 2026-10-05')
  expect(html).toContain('After a fall in the price the percentage is higher.')
})

it('a share without a price for weeks gets no percentage of it', async () => {
  dividends = [of('2026-10-05', 58)]
  vi.setSystemTime(new Date('2026-11-10T12:00Z'))
  expect(await page({ dividendYield: 3 })).toContain('Payouts: 58.00% of the latest price, ex-dividend day 2026-10-05')
  vi.setSystemTime(new Date('2026-11-11T12:00Z'))
  for (const quote of [{ dividendYield: 99 }, null]) {
    const html = await page(quote)
    expect(html).toContain('Payouts: no daily price since 2026-10-27')
    expect(html).not.toMatch(/58\.00|Yahoo itself|Counts what Yahoo|could not be loaded/)
  }
})

it('a share without any price says nothing about payouts', async () => {
  own = bars.map((bar) => ({ ...bar, close: null }))
  dividends = [of('2026-10-05')]
  const html = await page({ dividendYield: 3 })
  expect(html).toContain('Payouts: —')
  expect(html).not.toMatch(/Yahoo itself|Counts what Yahoo/)
})
