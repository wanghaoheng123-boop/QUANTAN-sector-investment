/**
 * Q-205 — the beta to SPY of a share whose exchange closes before New York. Every price is invented:
 * the share answers with 0.7 to SPY's return of the same day and with 0.5 to that of the day before,
 * and it has moves of its own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BETA_WITH_DAY_BEFORE, NO_BETA_ABROAD, SPY_DAY_MISMATCH, betaWithDayBefore } from '@/lib/quant/relativeStrength'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { quote = async () => null; chart = chartMock } }))

const DAYS = 400
const spy = Array.from({ length: DAYS }, (_, i) => 0.01 * Math.sin(i * 2.1) + 0.006 * Math.cos(i * 0.9))
/** Before the last 253 returns the share moves quite differently. */
const share = spy.map((r, i) => (i < DAYS - 253 ? 5 * r : 0.7 * r + 0.5 * spy[i - 1] + 0.004 * Math.cos(i * 1.3)))
/** The last 252 returns, and SPY's one day more. */
let YEAR: NonNullable<ReturnType<typeof betaWithDayBefore>>
beforeEach(() => { YEAR = betaWithDayBefore(share.slice(-253), spy.slice(-253))! })

function bars(returns: number[], hour: number) {
  let close = 100
  return returns.map((r, i) => {
    close *= Math.exp(r)
    return { date: new Date(Date.UTC(2025, 0, 1, hour) + i * 86_400_000), open: close, high: close, low: close, close, volume: 1 }
  })
}

async function analytics(instrumentType: string, exchangeTimezoneName: string, hour: number, days = DAYS, spyDays = DAYS, own = share) {
  chartMock.mockImplementation(async (symbol: string) => symbol === 'SPY'
    ? { quotes: spyDays ? bars(spy, 14) : [], meta: { exchangeTimezoneName: 'America/New_York', regularMarketPrice: 1 } }
    : { quotes: bars(own, hour).slice(-days), meta: { instrumentType, exchangeTimezoneName, currency: 'JPY' } })
  const { GET } = await import('@/app/api/analytics/[ticker]/route')
  const res = await GET(new Request('http://localhost/api/analytics/X'), { params: Promise.resolve({ ticker: 'X' }) })
  return res.json()
}

beforeEach(() => chartMock.mockReset())

describe('betaWithDayBefore', () => {
  it('gives the sum of both slopes and its standard error as numpy calculates them', () => {
    const x = [0.011, -0.004, 0.007, -0.013, 0.002, 0.009, -0.006, 0.015, -0.008, 0.003, -0.011, 0.005]
    const y = [0.004, 0.009, -0.002, 0.001, -0.009, 0.006, 0.005, -0.001, 0.012, -0.005, -0.003, -0.006]
    const fit = betaWithDayBefore(y, x)!
    expect(fit.beta).toBeCloseTo(1.2203262845392082, 10)
    expect(fit.standardError).toBeCloseTo(0.12059507323252716, 10)
  })

  it('gives nothing when SPY did not move', () => {
    expect(betaWithDayBefore([0.01, -0.02, 0.01, 0.03, -0.01], [0, 0, 0, 0, 0])).toBeNull()
  })
})

describe('/api/analytics', () => {
  it.each([['Asia/Tokyo', 1], ['Europe/Berlin', 8], ['Australia/Sydney', 1]])('a share in %s: both answers over the last year, and how it is made', async (zone, hour) => {
    const adv = await analytics('EQUITY', zone, hour)
    expect(adv.betaVsSpyLogReturns).toBeCloseTo(YEAR.beta, 10)
    expect(YEAR.beta).toBeCloseTo(1.2, 1)
    expect(adv.betaStandardError).toBeCloseTo(YEAR.standardError, 10)
    expect(YEAR.standardError).toBeGreaterThan(0.01)
    expect(adv.correlationVsSpy1y).toBeNull()
    expect(adv.note).toBe(`${BETA_WITH_DAY_BEFORE} ${SPY_DAY_MISMATCH} Quoted in JPY, SPY in US dollars; the change of the exchange rate is left out.`)
  })

  it.each(['ETF', 'CURRENCY', 'MUTUALFUND'])('%s outside the Americas: no beta, and the reason', async (type) => {
    expect(await analytics(type, 'Europe/London', 8)).toMatchObject({
      betaVsSpyLogReturns: null, betaStandardError: null, correlationVsSpy1y: null, note: `${NO_BETA_ABROAD} ${SPY_DAY_MISMATCH}`,
    })
  })

  it('a share in New York keeps its same-day beta and has no standard error', async () => {
    const adv = await analytics('EQUITY', 'America/New_York', 14)
    const mean = (v: number[]) => v.reduce((a, b) => a + b) / v.length
    const [x, y] = [spy.slice(-252), share.slice(-252)]
    const slope = mean(x.map((v, i) => (v - mean(x)) * (y[i] - mean(y)))) / mean(x.map((v) => (v - mean(x)) ** 2))
    expect(adv.betaVsSpyLogReturns).toBeCloseTo(slope, 10)
    expect(Math.abs(slope - 1.2)).toBeGreaterThan(0.1)
    expect(adv.betaStandardError).toBeNull()
    expect(adv.correlationVsSpy1y).not.toBeNull()
    expect(adv.note).toMatch(/^Beta is a quick OLS slope/)
  })

  it('a price that never moves, or no time zone: no beta, and the reason', async () => {
    const flat = await analytics('EQUITY', 'Asia/Tokyo', 1, 200, DAYS, spy.map(() => 0))
    expect(flat).toMatchObject({ betaVsSpyLogReturns: null, betaStandardError: null, note: `No beta to SPY: the price did not change in the last 198 sessions. ${SPY_DAY_MISMATCH}` })
    expect((await analytics('EQUITY', 'Asia/Tokyo', 1, DAYS, DAYS, spy.map(() => 0))).note).toMatch(/in the last 252 sessions/)
    expect(await analytics('EQUITY', '', 1)).toMatchObject({ betaVsSpyLogReturns: null, note: `${NO_BETA_ABROAD} ${SPY_DAY_MISMATCH}` })
  })

  it('too few days, or no SPY: no beta, and the reason', async () => {
    const short = await analytics('EQUITY', 'Asia/Tokyo', 1, 120)
    expect(short).toMatchObject({ betaVsSpyLogReturns: null, betaStandardError: null })
    expect(short.note).toBe(`No beta to SPY: it needs at least 120 shared daily returns, and there are 119. ${SPY_DAY_MISMATCH}`)
    expect((await analytics('EQUITY', 'Asia/Tokyo', 1, 121)).betaVsSpyLogReturns).toBeCloseTo(1.2, 1)
    expect((await analytics('EQUITY', 'Asia/Tokyo', 1, DAYS, 0)).note).toBe('No beta or correlation to SPY: the price history of SPY did not load.')
  })
})
