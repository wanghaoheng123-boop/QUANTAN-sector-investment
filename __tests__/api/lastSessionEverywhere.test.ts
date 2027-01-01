/**
 * Q-201 — for hours after a close Yahoo's newest daily row has no close, while the
 * same answer's `meta` has the price. The moving-average board, the sector ranking
 * and the Quant Lab routes dropped that row and worked on the day before.
 * Every price here is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({
  default: class { chart = chartMock; quote = async () => null; quoteSummary = async () => ({}) },
}))

const DAY = 86_400_000
const LAST = Date.parse('2026-12-22T14:30:00Z')
const SESSIONS = 300
/** A slow rise and then a fall of a fifth in the last session, which no reader can miss. */
const closeOf = (i: number) => (i === SESSIONS - 1 ? 320 : 100 + i)

/** `closeIn`: where Yahoo has the last session's close at this moment. */
function __SYNTHETIC__answer(closeIn: 'row' | 'meta' | 'nowhere') {
  const quotes = Array.from({ length: SESSIONS }, (_, i) => {
    const close = closeOf(i)
    const last = i === SESSIONS - 1
    return { date: new Date(LAST - (SESSIONS - 1 - i) * DAY), open: close, high: close + 80, low: close - 1, close: last && closeIn !== 'row' ? null : close, volume: 1000 }
  })
  const meta = { exchangeTimezoneName: 'America/New_York', instrumentType: 'EQUITY', currency: 'USD' }
  return { quotes, meta: closeIn === 'nowhere' ? meta : { ...meta, regularMarketPrice: closeOf(SESSIONS - 1), regularMarketTime: new Date('2026-12-22T21:00:00Z') } }
}

let ip = 0
const request = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { 'x-real-ip': `10.20.1.${++ip}` } })
const params = { params: Promise.resolve({ ticker: 'AAPL' }) }

const ROUTES: Record<string, () => Promise<Response>> = {
  'ma-deviation': async () => (await import('@/app/api/ma-deviation/route')).GET(request('/api/ma-deviation')),
  'sector-rotation': async () => (await import('@/app/api/sector-rotation/route')).GET(request('/api/sector-rotation')),
  analytics: async () => (await import('@/app/api/analytics/[ticker]/route')).GET(request('/api/analytics/AAPL'), params),
  fundamentals: async () => (await import('@/app/api/fundamentals/[ticker]/route')).GET(request('/api/fundamentals/AAPL'), params),
}

/** The route's answer without the times it was made at. The module is loaded anew: one of them keeps a copy. */
async function answerOf(route: string, closeIn: 'row' | 'meta' | 'nowhere', except: Record<string, 'nowhere'> = {}) {
  vi.resetModules()
  chartMock.mockImplementation(async (ticker: string) => __SYNTHETIC__answer(except[ticker] ?? closeIn))
  const res = await ROUTES[route]()
  expect(res.status).toBe(200)
  return JSON.parse(await res.text(), (key, value) => (/(At|_cachedAt)$/.test(key) ? undefined : value))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T12:00:00Z') })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers() })

describe.each(Object.keys(ROUTES))('/api/%s', (route) => {
  it('works on the last session as soon as Yahoo knows its price', async () => {
    expect(await answerOf(route, 'meta')).toEqual(await answerOf(route, 'row'))
  })

  it('(control) the last session changes the answer', async () => {
    expect(await answerOf(route, 'nowhere')).not.toEqual(await answerOf(route, 'row'))
  })
})

it('the board shows the last session\'s price and names the session', async () => {
  expect((await answerOf('ma-deviation', 'meta')).rows[0]).toMatchObject({ price: 320, tradingDays: SESSIONS, session: '2026-12-22' })
})

it('the ranking scores every close up to and including the last session', async () => {
  const { momentumScore } = await import('@/lib/quant/sectorRotation')
  const closes = Array.from({ length: SESSIONS }, (_, i) => closeOf(i))
  expect((await answerOf('sector-rotation', 'meta')).scores[0].momentum).toBe(momentumScore(closes))
})

describe('Yahoo has one fund\'s last session a day later than the others\' (Q-201 review)', () => {
  it('the board says which row is from which day', async () => {
    const { rows } = await answerOf('ma-deviation', 'meta', { XLK: 'nowhere' })
    const sessions = Object.fromEntries(rows.map((r: { ticker: string; session: string }) => [r.ticker, r.session]))
    expect(sessions).toMatchObject({ XLK: '2026-12-21', XLE: '2026-12-22', SPY: '2026-12-22' })
  })

  it('the ranking compares all funds on the newest session they share, and names it', async () => {
    const behind = await answerOf('sector-rotation', 'meta', { XLK: 'nowhere' })
    expect(behind.scores).toEqual((await answerOf('sector-rotation', 'nowhere')).scores)
    expect(behind.session).toBe('2026-12-21')
    expect((await answerOf('sector-rotation', 'meta')).session).toBe('2026-12-22')
  })
})

describe('the ranking, when the funds\' days differ (second Q-201 review)', () => {
  type Answer = ReturnType<typeof __SYNTHETIC__answer>
  /** Every fund has the last session's price, except for what `edits` does to its answer. */
  async function ranking(edits: Record<string, (answer: Answer) => Answer>) {
    vi.resetModules()
    chartMock.mockImplementation(async (ticker: string) => (edits[ticker] ?? edits.others ?? ((a: Answer) => a))(__SYNTHETIC__answer('meta')))
    const res = await ROUTES['sector-rotation']()
    return { ...(await res.json()), cache: res.headers.get('cache-control') }
  }
  const without = (n: number) => (a: Answer) => ({ ...a, quotes: a.quotes.slice(0, SESSIONS - n) })

  it('stops at a day every fund has a close for, not at the oldest last day', async () => {
    // Just after an open: the others have today's row and no close for the 22nd, where XLK ends.
    const { quotes, meta } = __SYNTHETIC__answer('nowhere')
    const today = { ...quotes[0], date: new Date(LAST + DAY) }
    const body = await ranking({ XLK: (a) => a, others: () => ({ quotes: [...quotes, today], meta }) })
    expect(body.session).toBe('2026-12-21')
    expect(body.scores).toEqual((await answerOf('sector-rotation', 'nowhere')).scores)
  })

  it('names a fund that the shared day leaves with too little history', async () => {
    const last = (n: number) => (a: Answer) => ({ ...a, quotes: a.quotes.slice(-n) })
    const body = await ranking({ XLRE: last(253), XLE: last(254), XLK: without(1) })
    expect(body.scores).toHaveLength(10)
    expect(body.excludedSectors).toEqual([{ etf: 'XLRE', reason: 'insufficient_data', closes: 252 }])
  })

  // XLK is the first fund in the list, XLC is in the middle and XLP the last.
  it.each(['XLK', 'XLP', 'XLC'])('leaves out %s, which stopped long ago, and says the ranking is incomplete', async (etf) => {
    const body = await ranking({ [etf]: without(8) })
    expect(body).toMatchObject({ session: '2026-12-22', degraded: true, excludedSectors: [{ etf, reason: 'no_close_for_session' }] })
    expect(body.error.message).toBe('1 of 11 sectors have no close for 2026-12-22 and are not ranked.')
    expect(body.scores).toHaveLength(10)
    expect(body.cache).not.toContain('3600')
  })

  it.each(['XLK', 'XLP', 'XLC'])('waits for %s, which has everything but the last session, and says that newer closes exist', async (etf) => {
    const body = await ranking({ [etf]: without(1) })
    expect(body).toMatchObject({ session: '2026-12-21', degraded: true, excludedSectors: [] })
    expect(body.error.message).toBe('Some sectors have a newer close; ranks are as of 2026-12-21.')
    expect(body.scores).toHaveLength(11)
    expect(body.cache).not.toContain('3600')
  })

  it('one fund with a row from the future does not throw out the others', async () => {
    const body = await ranking({ XLP: (a) => ({ ...a, quotes: [...a.quotes, { ...a.quotes[0], date: new Date(LAST + 8 * DAY) }] }) })
    expect(body).toMatchObject({ session: '2026-12-22', excludedSectors: [] })
    expect(body.degraded).toBeUndefined()
  })

  // Q-211: the answer may be stored for an hour, and a price of midday is no close.
  it.each([
    ['during a session it stops at the last finished day', '2026-12-23T16:00:00Z', '2026-12-22', false],
    ['a day counts once its prices no longer change', '2026-12-23T23:00:00Z', '2026-12-23', true],
  ])('%s', async (_name, now, session, counts) => {
    vi.setSystemTime(new Date(now))
    const { quotes, meta } = __SYNTHETIC__answer('row')
    const today = { ...quotes[0], date: new Date(LAST + DAY) }
    const period = { regular: { start: today.date, end: new Date('2026-12-23T21:00:00Z') } }
    const body = await ranking({ others: () => ({ quotes: [...quotes, today], meta: { ...meta, currentTradingPeriod: period } }) })
    const { scores: withoutToday } = await ranking({ others: () => ({ quotes, meta }) })
    expect(body.session).toBe(session)
    expect(body.degraded).toBeUndefined()
    expect(JSON.stringify(body.scores) !== JSON.stringify(withoutToday)).toBe(counts)
  })

  it('holes in one fund do not move the others back by weeks', async () => {
    const body = await ranking({ XLP: (a) => ({ ...a, quotes: [...a.quotes.slice(0, -21), ...a.quotes.slice(-1)] }), others: without(1) })
    expect(body).toMatchObject({ session: '2026-12-21', degraded: true, excludedSectors: [{ etf: 'XLP', reason: 'no_close_for_session' }] })
  })

  it('does not present month-old prices as today\'s ranking', async () => {
    const body = await ranking({ others: without(30) })
    expect(body).toMatchObject({ session: null, scores: [], degraded: true })
    expect(body.error.message).toBe('11 of 11 sectors have no close from the past week and are not ranked. No sector could be ranked.')
  })

  it('ranks the best fund first, with each fund\'s own prices', async () => {
    const { SECTORS } = await import('@/lib/sectors')
    // The steeper the rise of the invented series, the better the momentum at every horizon.
    const slope = (i: number) => 1 + ((i * 7) % 11) / 10
    const body = await ranking(Object.fromEntries(SECTORS.map(({ etf }, i) => [etf, () => ({
      quotes: Array.from({ length: SESSIONS }, (_, d) => {
        const close = 1000 * Math.exp((slope(i) * d) / SESSIONS)
        return { date: new Date(LAST - (SESSIONS - 1 - d) * DAY), open: close, high: close, low: close, close, volume: 1 }
      }),
      meta: __SYNTHETIC__answer('row').meta,
    })])))
    const best = SECTORS.map(({ etf }, i) => ({ etf, slope: slope(i) })).sort((a, b) => b.slope - a.slope).map(({ etf }) => etf)
    expect([...body.scores].sort((a, b) => a.rank - b.rank).map((s) => s.etf)).toEqual(best)
  })
})

it.each(Object.keys(ROUTES))('/api/%s: a close of zero is no price', async (route) => {
  const good = await answerOf(route, 'nowhere')
  chartMock.mockReset()
  vi.resetModules()
  const answer = __SYNTHETIC__answer('nowhere')
  Object.assign(answer.quotes[SESSIONS - 1], { close: 0, low: 0 })
  chartMock.mockResolvedValue(answer)
  const body = await (await ROUTES[route]()).json()
  const same = { 'ma-deviation': { rows: good.rows }, 'sector-rotation': { scores: good.scores }, analytics: { historyDays: SESSIONS - 1, betaVsSpyLogReturns: good.betaVsSpyLogReturns }, fundamentals: { technicals: good.technicals, relative: good.relative } }
  expect(body).toMatchObject(same[route as keyof typeof same])
})

it('a close of zero in the middle of the history does not move the date of the pivots', async () => {
  const good = await answerOf('fundamentals', 'row')
  chartMock.mockReset()
  vi.resetModules()
  const answer = __SYNTHETIC__answer('row')
  Object.assign(answer.quotes[100], { close: 0, low: 0 })
  chartMock.mockResolvedValue(answer)
  const { pivots } = await (await ROUTES.fundamentals()).json()
  expect(pivots.session).toBe('2026-12-22')
  expect(pivots).toEqual(good.pivots)
})

describe('beta and correlation to SPY (Q-203)', () => {
  /** Tokyo's days carry New York's dates and end 14.5 hours earlier. */
  async function bodyFor(route: 'analytics' | 'fundamentals', exchangeTimezoneName: string, currency = 'USD', instrumentType = 'ETF') {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      const answer = __SYNTHETIC__answer('row')
      return symbol === 'SPY' ? answer : { ...answer, meta: { ...answer.meta, exchangeTimezoneName, currency, instrumentType } }
    })
    return (await ROUTES[route]()).json()
  }

  it('are shown for a market whose day ends with New York\'s', async () => {
    expect(await bodyFor('analytics', 'America/Toronto')).toMatchObject({ betaVsSpyLogReturns: expect.closeTo(1, 10), correlationVsSpy1y: expect.closeTo(1, 10), note: expect.stringMatching(/OLS slope/) })
    expect((await bodyFor('fundamentals', 'America/Toronto')).relative).toMatchObject({ correlationVsSpy: expect.closeTo(1, 10), correlationUnavailable: null })
  })

  it('a price that is not in dollars is named beside every figure it shares with SPY (Q-208)', async () => {
    const CAD = 'Quoted in CAD, SPY in US dollars; the change of the exchange rate is left out.'
    expect((await bodyFor('analytics', 'America/Toronto', 'CAD')).note).toMatch(/OLS slope.* Quoted in CAD, SPY in US dollars; the change of the exchange rate is left out\.$/)
    expect((await bodyFor('analytics', 'America/Toronto')).note).not.toMatch(/Quoted in/)
    expect((await bodyFor('analytics', 'Asia/Tokyo', 'JPY')).note).not.toMatch(/Quoted in/) // no figure, nothing to explain
    expect((await bodyFor('analytics', 'Asia/Tokyo', 'JPY', 'EQUITY')).note).toMatch(/ Quoted in JPY, /)
    expect((await bodyFor('fundamentals', 'America/Toronto', 'CAD')).relative.currencyNote).toBe(CAD)
    expect((await bodyFor('fundamentals', 'Asia/Tokyo', 'JPY')).relative.currencyNote).toMatch(/^Quoted in JPY/)
  })

  it.each([
    ['a correlation but no beta', 61, false, true],
    ['a beta but no correlation', SESSIONS, true, true],
    ['neither', 61, true, false],
  ])('the exchange rate is mentioned with %s: %i days, flat price %s', async (_what, days, flat, mentioned) => {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      const answer = __SYNTHETIC__answer('row')
      if (symbol === 'SPY') return answer
      const quotes = answer.quotes.slice(-days).map((q) => (flat ? { ...q, open: 9, high: 9, low: 9, close: 9 } : q))
      return { quotes, meta: { ...answer.meta, currency: 'CAD' } }
    })
    const { note } = await (await ROUTES.analytics()).json()
    expect(/Quoted in CAD/.test(note)).toBe(mentioned)
  })

  const spyMove = (day: number) => 0.01 * Math.sin(day * 1.7)
  /** /api/analytics for an invented stock whose daily log return is `own(SPY's, day)`. */
  async function betaOf(own: (spy: number, day: number) => number) {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      let [spy, stock] = [100, 100]
      const quotes = __SYNTHETIC__answer('row').quotes.map((q, day) => {
        const move = spyMove(day)
        spy *= Math.exp(move)
        stock *= Math.exp(own(move, day))
        const close = symbol === 'SPY' ? spy : stock
        return { ...q, open: close, high: close, low: close, close }
      })
      return { quotes, meta: __SYNTHETIC__answer('row').meta }
    })
    return (await ROUTES.analytics()).json()
  }

  it('beta is the slope against SPY over the last 252 shared returns', async () => {
    // Three times SPY's moves for 126 days, once for the 126 before, not at all earlier; plus moves of its own.
    const times = (day: number) => (day >= SESSIONS - 126 ? 3 : day >= SESSIONS - 252 ? 1 : 0)
    const own = (spy: number, day: number) => times(day) * spy + 0.02 * Math.cos(day * 1.7)
    const { betaVsSpyLogReturns, correlationVsSpy1y } = await betaOf(own)
    const x = Array.from({ length: 252 }, (_, i) => spyMove(SESSIONS - 252 + i)), y = x.map((spy, i) => own(spy, SESSIONS - 252 + i))
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length
    const slope = mean(x.map((v, i) => (v - mean(x)) * (y[i] - mean(y)))) / mean(x.map((v) => (v - mean(x)) ** 2))
    expect(betaVsSpyLogReturns).toBeCloseTo(slope, 9)
    expect(correlationVsSpy1y).toBeGreaterThan(0.6)
    expect(correlationVsSpy1y).toBeLessThan(0.8)
  })

  it('a price that never changes has a beta of zero, and the note says why it has no correlation', async () => {
    expect(await betaOf(() => 0)).toMatchObject({ betaVsSpyLogReturns: 0, correlationVsSpy1y: null, note: 'No correlation to SPY: the price did not change in the last 252 sessions.' })
  })

  it('a price that never changed in a short history gets both reasons', async () => {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      const answer = __SYNTHETIC__answer('row')
      return symbol === 'SPY' ? answer : { ...answer, quotes: answer.quotes.slice(-61).map((q) => ({ ...q, open: 9, high: 9, low: 9, close: 9 })) }
    })
    expect((await (await ROUTES.analytics()).json()).note).toBe(
      'No beta to SPY: it needs at least 120 shared daily returns, and there are 60. No correlation to SPY: the price did not change in the last 60 sessions.')
  })

  it('says that a price history did not load, instead of counting to zero', async () => {
    const without = async (missing: string) => {
      vi.resetModules()
      chartMock.mockImplementation(async (symbol: string) => ({ ...__SYNTHETIC__answer('row'), ...(symbol === missing ? { quotes: [] } : {}) }))
      return (await (await ROUTES.analytics()).json()).note
    }
    expect(await without('SPY')).toBe('No beta or correlation to SPY: the price history of SPY did not load.')
  })

  it.each(['Asia/Tokyo', 'Europe/London'])('are refused with the reason for %s', async (zone) => {
    expect(await bodyFor('analytics', zone)).toMatchObject({ betaVsSpyLogReturns: null, correlationVsSpy1y: null, note: expect.stringMatching(/only for exchanges in the Americas/) })
    const { relative } = await bodyFor('fundamentals', zone)
    expect(relative).toMatchObject({ correlationVsSpy: null, correlationUnavailable: expect.stringMatching(/only for exchanges in the Americas/) })
    expect(relative.excessReturn60dVsSpy).not.toBeNull()
  })

  it.each([
    [30, false, false, /at least 30 shared daily returns, and there are 29/],
    [31, false, true, /No beta to SPY: it needs at least 120 shared daily returns, and there are 30/],
    [120, false, true, /at least 120 shared daily returns, and there are 119/],
    [121, true, true, /OLS slope/],
  ])('with %i shared days: beta %s, correlation %s, and the note says why', async (shared, beta, correlation, note) => {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      const answer = __SYNTHETIC__answer('row')
      return symbol === 'SPY' ? { ...answer, quotes: answer.quotes.slice(-shared) } : answer
    })
    const body = await (await ROUTES.analytics()).json()
    expect([body.betaVsSpyLogReturns !== null, body.correlationVsSpy1y !== null]).toEqual([beta, correlation])
    expect(body.note).toMatch(note)
  })

  it('days are paired by the exchange\'s date: Sydney\'s Monday opens on the UTC Sunday', async () => {
    vi.resetModules()
    chartMock.mockImplementation(async (symbol: string) => {
      const answer = __SYNTHETIC__answer('row')
      if (symbol === 'SPY') return answer
      // Sydney's bar for the same trading day is stamped 15.5 hours earlier.
      const quotes = answer.quotes.map((q) => ({ ...q, date: new Date(q.date.getTime() - 15.5 * 3_600_000) }))
      return { quotes, meta: { ...answer.meta, exchangeTimezoneName: 'Australia/Sydney' } }
    })
    const { relative } = await (await ROUTES.fundamentals()).json()
    expect(relative).toMatchObject({ alignedSessions: SESSIONS, excessReturn20dVsSpy: 0 })
  })
})

describe('the pivots of /api/fundamentals name the last finished session (Q-203)', () => {
  afterEach(() => { vi.useRealTimers() })
  const day = (start: string, end: string) => ({ regular: { start: new Date(start), end: new Date(end) } })
  const US_22 = day('2026-12-22T14:30Z', '2026-12-22T21:00Z')
  const US_23 = day('2026-12-23T14:30Z', '2026-12-23T21:00Z')

  it.each([
    ['the session runs', 'America/New_York', US_22, 0, '2026-12-22T20:00Z', '2026-12-21'],
    ['Sao Paulo trades an hour past the close Yahoo states (measured)', 'America/Sao_Paulo', day('2026-12-22T13:00Z', '2026-12-22T20:00Z'), 0, '2026-12-22T21:20Z', '2026-12-21'],
    ['two hours after the stated close', 'America/New_York', US_22, 0, '2026-12-22T23:00Z', '2026-12-22'],
    ['the next morning', 'America/New_York', US_23, 0, '2026-12-23T08:46Z', '2026-12-22'],
    ['Tokyo runs, a day ahead of SPY', 'Asia/Tokyo', day('2026-12-23T00:00Z', '2026-12-23T06:30Z'), DAY, '2026-12-23T03:00Z', '2026-12-22'],
  ])('%s', async (_when, exchangeTimezoneName, currentTradingPeriod, ahead, now, session) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    vi.resetModules()
    const spy = __SYNTHETIC__answer('row')
    const quotes = spy.quotes.map((q) => ({ ...q, date: new Date(q.date.getTime() + ahead) }))
    chartMock.mockImplementation(async (symbol: string) =>
      (symbol === 'SPY' ? spy : { quotes, meta: { ...spy.meta, exchangeTimezoneName, currentTradingPeriod } }))
    const { pivots } = await (await ROUTES.fundamentals()).json()
    const bar = quotes.find((q) => q.date.toISOString().startsWith(session))!
    expect(pivots).toMatchObject({ session, pivot: expect.closeTo((bar.high + bar.low + bar.close!) / 3, 8) })
  })
})
