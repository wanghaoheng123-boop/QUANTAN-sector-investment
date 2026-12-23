/**
 * Q-201 — for hours after a close Yahoo's newest daily row has no close, while the
 * same answer's `meta` has the price. The moving-average board and the sector
 * ranking dropped that row and worked on the day before.
 * Every price here is invented.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { chartMock } = vi.hoisted(() => ({ chartMock: vi.fn() }))
vi.mock('yahoo-finance2', () => ({ default: class { chart = chartMock } }))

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

const ROUTES: Record<string, () => Promise<Response>> = {
  'ma-deviation': async () => (await import('@/app/api/ma-deviation/route')).GET(request('/api/ma-deviation')),
  'sector-rotation': async () => (await import('@/app/api/sector-rotation/route')).GET(request('/api/sector-rotation')),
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
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T02:00:00Z') })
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
  expect(body).toMatchObject(route === 'ma-deviation' ? { rows: good.rows } : { scores: good.scores })
})
