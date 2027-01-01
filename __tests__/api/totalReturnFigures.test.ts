/**
 * Q-306 — a fund that pays out a fifth of its price has not lost a fifth. The same security twice: once
 * with a payout and the fall of the price that goes with it, once with neither. Every figure about returns
 * has to be the same, and every price figure its own. Real routes, invented prices.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock; quote = async () => null; quoteSummary = async () => ({}) } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(() => null) }))

const DAY = 86_400_000
const LAST = Date.parse('2026-12-22T14:30:00Z')
type Spec = { days?: number; payout?: boolean; type?: string; phase?: number }

function __SYNTHETIC__answer({ days = 300, payout = false, type = 'EQUITY', phase = 0 }: Spec) {
  const exDay = days - 15
  const quotes = [], dividends = []
  for (let i = 0, whole = 100; i < days; i++) {
    whole *= 1 + 0.0004 + Math.sin(i * 1.7 + phase) * 0.008
    const close = payout && i >= exDay ? whole * 0.8 : whole
    const date = new Date(LAST - (days - 1 - i) * DAY)
    quotes.push({ date, open: close, high: close * 1.01, low: close * 0.99, close, volume: 1000 })
    if (payout && i === exDay) dividends.push({ date, amount: whole * 0.2 })
  }
  return {
    quotes, events: payout ? { dividends } : undefined,
    meta: { exchangeTimezoneName: 'America/New_York', instrumentType: type, currency: 'USD', regularMarketPrice: quotes.at(-1)!.close, regularMarketTime: new Date('2026-12-22T21:00:00Z') },
  }
}

async function figures(own: Spec, spy: Spec = { phase: 1 }) {
  chartMock.mockImplementation(async (symbol: string) => __SYNTHETIC__answer(symbol === 'SPY' ? spy : own))
  const get = async (route: 'fundamentals' | 'analytics') => {
    const { GET } = await import(`@/app/api/${route}/[ticker]/route`)
    const res = await GET(new NextRequest(`http://localhost/api/${route}/FUND`), { params: Promise.resolve({ ticker: 'FUND' }) })
    expect(res.status).toBe(200)
    return res.json()
  }
  const [f, a] = [await get('fundamentals'), await get('analytics')]
  const t = f.technicals
  return {
    returns: {
      vol: f.volatility.annualized, drawdown: t.maxDrawdownPct, sharpe: t.sharpe, error: t.sharpeStandardError, sortino: t.sortino, vol20over60: t.volRegime20over60,
      excess20: f.relative.excessReturn20dVsSpy, excess60: f.relative.excessReturn60dVsSpy, rho: f.relative.correlationVsSpy,
      upDays: a.winRate252d, mean: a.avgDailyReturn, beta: a.betaVsSpyLogReturns, rho1y: a.correlationVsSpy1y,
    },
    prices: { sma20: t.sma20, low: f.range52w.low, atr: t.atr14 },
    days: t.returnDays, missing: t.ratiosUnavailable, sources: f.dataLineage.sources.join(' '),
  }
}
const near = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, expect.closeTo(v, 9)]))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T12:00:00Z') })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers() })

describe('a payout is no loss', () => {
  it('of the security: figures about returns do not change, those about prices do', async () => {
    const [plain, paid] = [await figures({}), await figures({ payout: true })]
    for (const [name, value] of Object.entries(plain.returns)) expect(value, name).toEqual(expect.any(Number))
    expect(paid.returns).toEqual(near(plain.returns))
    expect(paid.prices.sma20).toBeLessThan(plain.prices.sma20)
    expect(paid.prices.low).toBeLessThan(plain.prices.low)
    expect(paid.prices.atr).not.toBeCloseTo(plain.prices.atr, 2)
  })

  it('of SPY: the comparisons do not change', async () => {
    expect((await figures({}, { phase: 1, payout: true })).returns).toEqual(near((await figures({})).returns))
  })

  it('an unreadable one is left out, and that is logged', async () => {
    const warn = vi.mocked(console.warn)
    chartMock.mockResolvedValue({ ...__SYNTHETIC__answer({ payout: true }), events: { dividends: [{ date: 'soon', amount: 5 }, { date: new Date(LAST), amount: -1 }, null] } })
    const { fetchYahooChart } = await import('@/lib/data/yahooQuotes')
    expect((await fetchYahooChart('FUND', new Date(0), '1d')).dividends).toEqual([])
    expect(warn.mock.calls.flat().join(' ')).toMatch(/FUND.*3/)
    for (const events of [undefined, null, 5, { dividends: 'none' }]) {
      chartMock.mockResolvedValue({ ...__SYNTHETIC__answer({}), events })
      expect((await fetchYahooChart('FUND', new Date(0), '1d')).dividends).toEqual([])
    }
  })
})

describe('the year of a coin has 365 trading days', () => {
  it('in its volatility, its Sharpe and its Sortino ratio', async () => {
    const [share, coin] = [(await figures({})).returns, (await figures({ type: 'CRYPTOCURRENCY' })).returns]
    const more = Math.sqrt(365 / 252)
    expect(coin.vol / share.vol).toBeCloseTo(more, 9)
    expect(coin.sortino / share.sortino).toBeCloseTo(more, 9)
    expect(coin.vol20over60).toBeCloseTo(share.vol20over60, 9)
    // The mean is 365 daily returns less 4% a year.
    const perYear = (r: typeof share, n: number) => (r.sharpe * r.vol) / n
    expect(perYear(coin, 365) + 0.04 / 365).toBeCloseTo(perYear(share, 252) + 0.04 / 252, 5)
  })
})

describe('a Sharpe ratio needs a sample', () => {
  it.each([[121, 120, true], [120, 119, false], [29, 28, false]])('%s closes are %s returns', async (days, n, shown) => {
    const { returns, missing, days: counted } = await figures({ days }, { days, phase: 1 })
    expect(counted).toBe(n)
    expect([returns.sharpe !== null, returns.sortino !== null, returns.error !== null]).toEqual([shown, shown, shown])
    expect(missing).toBe(shown ? null : `No Sharpe or Sortino ratio: they need at least 120 daily returns, and there are ${n}.`)
  })

  it('comes with its standard error (Lo 2002, equation 9)', async () => {
    const { returns, days } = await figures({})
    expect(days).toBe(299)
    expect(returns.error).toBeCloseTo(Math.sqrt((1 + (returns.sharpe / Math.sqrt(252)) ** 2 / 2) / 299) * Math.sqrt(252), 9)
  })
})

it('the note names the sessions that there are', async () => {
  expect((await figures({ days: 130 }, { days: 130 })).sources).toContain('daily chart (130 sessions)')
})
