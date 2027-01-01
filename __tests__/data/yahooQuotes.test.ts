/**
 * Q-185 — the Yahoo quote entry point, over the REAL yahoo-finance2 with only
 * `fetch` replaced. A mocked quote() hides two things: the library converts
 * values in place, and it answers a list for a list and one row for one symbol.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchYahooQuotes, parseYahooQuotes } from '@/lib/data/yahooQuotes'

const NOW = Date.parse('2026-10-17T12:00:00Z')
const LAST_TRADE = '2026-10-16T20:00:00.000Z'
const STAMP = Date.parse(LAST_TRADE) / 1000

/** A row the library's own schema accepts, as Yahoo sends it. */
const __SYNTHETIC__row = (symbol: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  language: 'en-US', region: 'US', quoteType: 'EQUITY', triggerable: true, marketState: 'CLOSED', tradeable: false,
  exchange: 'NMS', exchangeTimezoneName: 'America/New_York', exchangeTimezoneShortName: 'EDT', gmtOffSetMilliseconds: -14400000,
  market: 'us_market', esgPopulated: false, sourceInterval: 15, exchangeDataDelayedBy: 0, fullExchangeName: 'NasdaqGS',
  symbol, currency: 'USD', regularMarketPrice: 100, regularMarketChange: 1.6, regularMarketChangePercent: 1.6, regularMarketVolume: 1000,
  regularMarketTime: STAMP, fiftyTwoWeekHigh: 120, fiftyTwoWeekLow: 80, trailingPE: 30, marketCap: 3.5e12, ...patch,
})
const EXPECTED = {
  ticker: 'AAPL', currency: 'USD', price: 100, change: 1.6, changePct: 1.6, volume: 1000,
  high52w: 120, low52w: 80, pe: 30, marketCap: 3.5e12, quoteTime: LAST_TRADE,
  marketOpen: false, calendar: 'us-equity', timeZone: 'America/New_York',
}

let answer: (symbols: string[]) => unknown
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = new URL(String(input))
    const headers = { 'set-cookie': 'A3=x; Domain=.yahoo.com; Path=/; Expires=Wed, 01 Jan 2099 00:00:00 GMT' }
    if (url.pathname.endsWith('/getcrumb')) return new Response('crumb', { headers })
    if (!url.pathname.endsWith('/v7/finance/quote')) return new Response('<html></html>', { headers })
    const result = answer((url.searchParams.get('symbols') ?? '').split(','))
    return new Response(JSON.stringify({ quoteResponse: { result, error: null } }), { headers })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); warn.mockRestore() })

describe('fetchYahooQuotes, over the real library', () => {
  it('reads every field of one ticker', async () => {
    answer = (s) => s.map((x) => __SYNTHETIC__row(x))
    expect((await fetchYahooQuotes(['AAPL'])).get('AAPL')).toEqual(EXPECTED)
    expect(warn).not.toHaveBeenCalled()
  })

  it('one unreadable row costs that ticker only, and is logged by name', async () => {
    answer = (s) => s.map((x) => __SYNTHETIC__row(x, x === 'AAPL' ? { regularMarketPrice: 'N/A' } : {}))
    expect([...(await fetchYahooQuotes(['AAPL', 'QQQ', 'SPY'])).keys()]).toEqual(['QQQ', 'SPY'])
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0])).toContain('AAPL')
  })

  // The library's own validation rejects a WHOLE batch for one of these. In
  // production on 2026-12-22 `AAPL,BRK.B` answered 500 for both tickers.
  it.each([
    ['a field we do not read', { sharesOutstanding: null }, {}],
    ['a market state the library does not know', { marketState: 'HALTED' }, { marketOpen: null }],
    ['a required flag missing', { esgPopulated: undefined }, {}],
  ])('%s costs nothing else', async (_name, patch, change) => {
    answer = (s) => s.map((x) => __SYNTHETIC__row(x, patch))
    expect((await fetchYahooQuotes(['AAPL'])).get('AAPL')).toEqual({ ...EXPECTED, ...change })
  })

  it("BRK.B's stub row (no price, and invalid to the library) costs BRK.B only", async () => {
    answer = (s) => s.map((x) => __SYNTHETIC__row(x, x === 'BRK.B' ? { regularMarketPrice: undefined, esgPopulated: undefined } : {}))
    const quotes = await fetchYahooQuotes(['AAPL', 'BRK.B'])
    expect(quotes.get('AAPL')).toEqual(EXPECTED)
    expect(quotes.has('BRK.B')).toBe(false)
  })

  it('an unknown ticker is an empty answer, not a failure', async () => {
    answer = () => []
    expect((await fetchYahooQuotes(['ZZZZ'])).size).toBe(0)
  })

  it('a stamp in milliseconds is unknown, not the year 58761', async () => {
    answer = (s) => s.map((x) => __SYNTHETIC__row(x, { regularMarketTime: STAMP * 1000 }))
    expect((await fetchYahooQuotes(['AAPL'])).get('AAPL')?.quoteTime).toBeNull()
  })
})

describe('parseYahooQuotes', () => {
  const read = (patch: Record<string, unknown>) => parseYahooQuotes([__SYNTHETIC__row('AAPL', patch), __SYNTHETIC__row('SPY')], ['AAPL', 'SPY'], NOW)

  it.each([undefined, 0, -5])('price %j: Yahoo has no price, so there is no quote and nothing to report', (regularMarketPrice) => {
    const { quotes, unusable } = read({ regularMarketPrice })
    expect([...quotes.keys()]).toEqual(['SPY'])
    expect(unusable).toEqual([])
  })

  it.each([null, NaN, Infinity, '100', '', true, {}, []])('price %j: unreadable, so there is no quote and it is reported', (regularMarketPrice) => {
    const { quotes, unusable } = read({ regularMarketPrice })
    expect([...quotes.keys()]).toEqual(['SPY'])
    expect(unusable).toEqual(['AAPL'])
  })

  it.each([
    ['regularMarketChange', 'change'], ['regularMarketVolume', 'volume'], ['fiftyTwoWeekHigh', 'high52w'],
    ['fiftyTwoWeekLow', 'low52w'], ['trailingPE', 'pe'], ['marketCap', 'marketCap'],
  ])('%s missing or malformed is null, never 0, and changes nothing else', (vendor, ours) => {
    for (const bad of [undefined, null, NaN, Infinity, 'N/A', '', '7', false, {}, []]) {
      expect(read({ [vendor]: bad }).quotes.get('AAPL'), JSON.stringify(bad)).toEqual({ ...EXPECTED, [ours]: null })
    }
  })

  it.each(['regularMarketVolume', 'marketCap'])('%s cannot be negative', (field) => {
    expect(Object.values(read({ [field]: -7 }).quotes.get('AAPL')!)).not.toContain(-7)
  })

  it('a negative P/E and a negative 52-week low are real values', () => {
    expect(read({ trailingPE: -3, fiftyTwoWeekLow: -40.32 }).quotes.get('AAPL')).toMatchObject({ pe: -3, low52w: -40.32 })
  })

  it.each(['', ' ', false, true, [], '1.6'])('percent %j is not a measured move', (regularMarketChangePercent) => {
    expect(read({ regularMarketChangePercent, regularMarketChange: undefined }).quotes.get('AAPL')).toMatchObject({ change: null, changePct: null })
  })

  it.each([undefined, null, 'garbage', {}, new Date(NaN), 0, 1e20, new Date(NOW + 6 * 60_000)])('trade time %j is unknown', (regularMarketTime) => {
    expect(read({ regularMarketTime }).quotes.get('AAPL')).toEqual({ ...EXPECTED, quoteTime: null })
  })

  it('reads a Date and raw epoch seconds alike, and allows small clock skew', () => {
    for (const regularMarketTime of [new Date(LAST_TRADE), STAMP]) expect(read({ regularMarketTime }).quotes.get('AAPL')).toEqual(EXPECTED)
    expect(read({ regularMarketTime: new Date(NOW + 60_000) }).quotes.get('AAPL')?.quoteTime).toBe('2026-10-17T12:01:00.000Z')
  })

  it("never publishes one security's price under another's name", () => {
    const { quotes, unusable } = parseYahooQuotes([__SYNTHETIC__row('MSFT'), __SYNTHETIC__row('aapl')], ['AAPL'], NOW)
    expect(quotes.size).toBe(0)
    expect(unusable).toEqual(['MSFT', 'aapl'])
  })

  it('matches by symbol, not position, and keeps the order Yahoo sent', () => {
    const symbols = ['^VIX', 'GC=F', 'BRK-B', 'BTC-USD']
    const { quotes } = parseYahooQuotes(symbols.map((s, i) => __SYNTHETIC__row(s, { regularMarketPrice: i + 1 })), [...symbols].reverse(), NOW)
    expect([...quotes].map(([k, q]) => [k, q.ticker, q.price])).toEqual(symbols.map((s, i) => [s, s, i + 1]))
  })

  it.each([null, undefined, 5, 'x', [], {}, { symbol: '' }, { symbol: 7 }])('row %j is skipped and the next one still read', (bad) => {
    const { quotes, unusable } = parseYahooQuotes([bad, __SYNTHETIC__row('AAPL')], ['AAPL'], NOW)
    expect(quotes.get('AAPL')).toEqual(EXPECTED)
    expect(unusable).toHaveLength(1)
  })

  it.each([null, 'N/A'])('throws when every price is %j: the feed is broken, not empty', (regularMarketPrice) => {
    expect(() => parseYahooQuotes([__SYNTHETIC__row('AAPL', { regularMarketPrice })], ['AAPL'], NOW)).toThrow(/no readable quote.*AAPL/)
  })

  it.each([undefined, ''])('throws when every row has symbol %j: Yahoo renamed or dropped the field', (symbol) => {
    expect(() => parseYahooQuotes([__SYNTHETIC__row('AAPL', { symbol })], ['AAPL'], NOW)).toThrow(/no readable quote/)
  })

  it.each([null, undefined, {}, 'x'])('throws when the answer is %j, not a list', (raw) => {
    expect(() => parseYahooQuotes(raw, ['AAPL'], NOW)).toThrow(/not a list/)
  })
})

// Q-195: a price is meaningless without the unit it is in.
describe('parseYahooQuotes — the unit of the price', () => {
  const read = (patch: Record<string, unknown>) =>
    parseYahooQuotes([__SYNTHETIC__row('AAPL', patch)], ['AAPL'], NOW).quotes.get('AAPL')

  it.each(['USD', 'GBp', 'ZAc', 'ILA', 'USX', 'JPY', 'EUR'])('passes %s through exactly', (currency) => {
    expect(read({ currency })?.currency).toBe(currency)
  })

  it('an index is points, not money, whatever currency Yahoo names', () => {
    expect(read({ quoteType: 'INDEX', currency: 'USD' })).toMatchObject({ currency: null, price: 100 })
  })

  // Q-304: Yahoo names a currency for these as it does for gold. A point is no dollar: one point of ES=F is worth 50.
  it.each([
    ['ES=F', 'USD', null], ['ESH27.CME', 'USD', null], ['NIY=F', 'JPY', null], ['XAF=F', 'USD', null], ['ZN=F', 'USD', null],
    ['SR3=F', 'USD', null], ['10Y=F', 'USD', null], ['GC=F', 'USD', 'USD'], ['ZC=F', 'USX', 'USX'], ['6E=F', 'USD', 'USD'], ['BTC=F', 'USD', 'USD'],
  ])('%s in %s has the unit %j', (symbol, currency, unit) => {
    expect(parseYahooQuotes([__SYNTHETIC__row(symbol, { quoteType: 'FUTURE', currency })], [symbol], NOW).quotes.get(symbol)?.currency).toBe(unit)
  })

  it('a share with the letters of a future keeps its currency', () => {
    expect(parseYahooQuotes([__SYNTHETIC__row('ES')], ['ES'], NOW).quotes.get('ES')?.currency).toBe('USD')
  })

  it.each([undefined, null, '', 5, {}, ['USD']])('currency %j is null and the row is still read', (currency) => {
    expect(read({ currency })).toEqual({ ...EXPECTED, currency: null })
  })

  it.each([undefined, null, 5, {}])('quoteType %j does not make the row unreadable or drop the currency', (quoteType) => {
    expect(read({ quoteType })).toEqual(EXPECTED)
  })
})

describe('whether the security\'s own market is open (Q-198)', () => {
  const read = (patch: Record<string, unknown>) => parseYahooQuotes([__SYNTHETIC__row('AAPL', patch)], ['AAPL'], NOW).quotes.get('AAPL')

  it.each([['REGULAR', true], ['PRE', false], ['PREPRE', false], ['POST', false], ['POSTPOST', false], ['CLOSED', false]])('%s', (marketState, marketOpen) => {
    expect(read({ marketState, regularMarketTime: new Date(NOW - 60_000) })).toMatchObject({ marketOpen })
  })

  it.each([undefined, null, '', 'HALTED', 'regular', 1])('%j is not known to be either', (marketState) => {
    expect(read({ marketState })).toMatchObject({ marketOpen: null, price: 100 })
  })

  // Yahoo says REGULAR for futures ten hours after their last trade (seven contracts, 2026-12-23), and until
  // the usual close on the half days of Paris, Sydney and Toronto (2026-12-24).
  it.each([
    ['us24_market', 44, true], ['us24_market', 45, null], ['us24_market', null, null],
    ['jp_market', 44, true], ['jp_market', 45, null], ['jp_market', null, null], ['cboe_market', 44, true],
  ])('REGULAR on %s with a last trade %s minutes ago: open is %s', (market, minutes, marketOpen) => {
    const regularMarketTime = minutes === null ? undefined : new Date(NOW - minutes * 60_000)
    expect(read({ marketState: 'REGULAR', market, regularMarketTime })).toMatchObject({ marketOpen })
  })

  it('a time stamp far in the future is no proof of a trade', () => {
    expect(read({ marketState: 'REGULAR', market: 'jp_market', regularMarketTime: new Date(NOW + 86_400_000) })).toMatchObject({ marketOpen: null })
  })

  // 2026-12-24: at least 8 of 27 indices went on for one to four and a half hours after their market had closed early, with fresh stamps.
  it.each([
    ['2026-12-24T15:00:00Z', 'INDEX', 'fr_market', null], ['2026-12-31T04:30:00Z', 'INDEX', 'au_market', null],
    ['2028-12-22T15:00:00Z', 'INDEX', 'fr_market', null], ['2028-12-29T15:00:00Z', 'INDEX', 'fr_market', null], // the 24th and 31st are Sundays
    ['2033-12-23T15:00:00Z', 'INDEX', 'fr_market', null], ['2033-12-30T15:00:00Z', 'INDEX', 'fr_market', null], // Saturdays
    ['2026-12-23T23:30:00Z', 'INDEX', 'au_market', true], ['2026-12-24T23:30:00Z', 'INDEX', 'au_market', null], // the UTC date counts
    ['2026-12-23T15:00:00Z', 'INDEX', 'fr_market', true], ['2027-12-22T15:00:00Z', 'INDEX', 'fr_market', true], ['2026-11-24T15:00:00Z', 'INDEX', 'fr_market', true],
    ['2026-12-24T15:00:00Z', 'EQUITY', 'fr_market', true], // a share gets no stamp after its last trade
    ['2026-12-24T17:30:00Z', 'INDEX', 'us_market', true],
  ])('at %s an %s on %s with a trade a minute ago: open is %s', (at, quoteType, market, marketOpen) => {
    const now = Date.parse(at)
    const row = __SYNTHETIC__row('^X', { marketState: 'REGULAR', quoteType, market, regularMarketTime: new Date(now - 60_000) })
    expect(parseYahooQuotes([row], ['^X'], now).quotes.get('^X')).toMatchObject({ marketOpen })
  })

  // ^VIX stopped at 18:15 UTC on 2026-12-24, and Yahoo said REGULAR until 21:15.
  it.each([
    ['2026-10-16T19:00:00Z', true], ['2026-10-16T20:59:00Z', false], ['2026-10-17T15:00:00Z', false],
  ])('a US security without a recent trade follows the US clock: at %s open is %s', (at, marketOpen) => {
    const now = Date.parse(at)
    for (const regularMarketTime of [undefined, new Date(now - 45 * 60_000)]) {
      const row = __SYNTHETIC__row('^VIX', { marketState: 'REGULAR', market: 'cboe_market', regularMarketTime })
      expect(parseYahooQuotes([row], ['^VIX'], now).quotes.get('^VIX')).toMatchObject({ marketOpen })
    }
  })

  it('a future that Yahoo calls closed is closed', () => {
    expect(read({ marketState: 'POSTPOST', market: 'us24_market', regularMarketTime: new Date(NOW - 60_000) })).toMatchObject({ marketOpen: false })
  })

  // Q-246: what CME trades around the clock, by Yahoo's symbols. QBTC and the euro contracts pause at weekends, BCH is scrap steel.
  it.each<[string, boolean]>([
    ...'BTC ETH SOL XRP ADA LNK XLM AVA SUI MBT MET MSL MXP MCA MLN MXL MAV MSU 1OZ SIC'.split(' ').map((root): [string, boolean] => [`${root}=F`, true]),
    ['BTCF27.CME', true], ['1OZG27.CMX', true],
    ['QBTC=F', false], ['EBM=F', false], ['EEM=F', false], ['BCH=F', false], ['GC=F', false], ['MGCG27.CMX', false], ['ESH27.CME', false],
  ])('%s, CLOSED at Yahoo, traded 5 minutes ago: open is %s', (symbol, marketOpen) => {
    const row = __SYNTHETIC__row(symbol, { market: 'us24_market', marketState: 'CLOSED', regularMarketTime: new Date(NOW - 5 * 60_000) })
    expect(parseYahooQuotes([row], [symbol], NOW).quotes.get(symbol)).toMatchObject({ marketOpen })
  })

  // On Christmas morning Yahoo said CLOSED for these while they traded.
  it.each([
    ['BTC=F', 'CLOSED', 5, true], ['MSU=F', 'CLOSED', 44, true], ['BTC=F', 'REGULAR', 5, true], ['BTC=F', undefined, 5, true],
    ['BTC=F', 'CLOSED', 46, null], ['BTC=F', 'REGULAR', 46, null],
    ['ES=F', 'CLOSED', 5, false], ['AAPL', 'CLOSED', 5, false], ['BTC-USD', 'CLOSED', 5, false],
  ])('%s, state %s, last trade %s minutes ago: open is %s', (symbol, marketState, minutes, marketOpen) => {
    const row = __SYNTHETIC__row(symbol, { market: 'us24_market', marketState, regularMarketTime: new Date(NOW - minutes * 60_000) })
    expect(parseYahooQuotes([row], [symbol], NOW).quotes.get(symbol)).toMatchObject({ marketOpen })
  })

  // As measured on 37 live symbols, 2026-12-23. The time zone alone cannot tell: ^VIX is Chicago, gold is New York.
  it.each([
    ['us_market', 'us-equity'], ['cboe_market', 'us-equity'], ['usir_market', 'us-equity'],
    ['us24_market', 'unknown'], ['ca_market', 'unknown'], ['jp_market', 'unknown'], ['ccc_market', 'unknown'], [undefined, 'unknown'], [7, 'unknown'],
  ])('%s has the %s calendar', (market, calendar) => {
    expect(read({ market })).toMatchObject({ calendar })
  })

  it.each([undefined, null, '', 9])('a time zone of %j is null', (exchangeTimezoneName) => {
    expect(read({ exchangeTimezoneName })).toMatchObject({ timeZone: null, price: 100 })
  })
})
