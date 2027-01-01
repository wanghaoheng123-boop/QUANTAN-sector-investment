/**
 * Q-197 — Yahoo's daily rows, one candle per exchange day. Shapes as measured on
 * 49 live symbols on 2026-12-23; every price is invented.
 */
import { describe, expect, it } from 'vitest'
import { dailyCandles, dayTiming, periodCandles, type YahooChartRow } from '@/lib/data/yahooBars'

const NY = { exchangeTimezoneName: 'America/New_York', instrumentType: 'EQUITY' }
const row = (date: string, close: number | null = 505, rest: Partial<YahooChartRow> = {}): YahooChartRow =>
  ({ date: new Date(date), open: 500, high: 510, low: 490, close, volume: 7, ...rest })
const days = (rows: YahooChartRow[], meta?: Record<string, unknown>) => dailyCandles(rows, meta).candles.map((c) => c.time)

describe('the last session after the close', () => {
  const rows = [row('2026-12-21T14:30Z', 501), row('2026-12-22T14:30Z', null)]
  const meta = { ...NY, regularMarketPrice: 507, regularMarketTime: new Date('2026-12-22T21:00Z') }

  it('Yahoo leaves its close out; the price in the same answer completes it', () => {
    expect(dailyCandles(rows, meta)).toEqual({
      candles: [
        { time: '2026-12-21', open: 500, high: 510, low: 490, close: 501, volume: 7 },
        { time: '2026-12-22', open: 500, high: 510, low: 490, close: 507, volume: 7 },
      ],
      lastTradeDay: '2026-12-22',
      missingDay: null,
    })
  })

  it.each([
    ['is from the next day', { regularMarketTime: new Date('2026-12-23T15:00Z') }, '2026-12-23'],
    ['is above the high', { regularMarketPrice: 510.01 }, '2026-12-22'],
    ['is below the low', { regularMarketPrice: 489.99 }, '2026-12-22'],
    ['is absent', { regularMarketPrice: undefined }, '2026-12-22'],
    ['has no time', { regularMarketTime: undefined }, null],
  ])('the bar stays out when that price %s', (_name, over, lastTradeDay) => {
    const answer = dailyCandles(rows, { ...meta, ...over })
    expect(answer.candles.map((c) => c.time)).toEqual(['2026-12-21'])
    expect(answer.lastTradeDay).toBe(lastTradeDay)
  })

  it('its range holds its open', () => {
    const { candles } = dailyCandles([row('2026-12-22T14:30Z', null, { open: 480 })], meta)
    expect(candles).toMatchObject([{ open: 480, high: 510, low: 480, close: 507 }])
  })

  it('a close at the low counts as inside, although Yahoo stores bars with less precision than the price', () => {
    const low = Math.fround(490.1)
    expect(low).toBeGreaterThan(490.1)
    expect(days([row('2026-12-22T14:30Z', null, { low })], { ...meta, regularMarketPrice: 490.1 })).toEqual(['2026-12-22'])
  })

  it('and so does a close at the high', () => {
    const high = Math.fround(510.3)
    expect(high).toBeLessThan(510.3)
    expect(days([row('2026-12-22T14:30Z', null, { high })], { ...meta, regularMarketPrice: 510.3 })).toEqual(['2026-12-22'])
  })

  it.each(['open', 'high', 'low'] as const)('a bar without its %s is not completed', (field) => {
    expect(days([row('2026-12-22T14:30Z', null, { [field]: null })], meta)).toEqual([])
  })

  it('a priced row for the same day wins over the unfinished one, in either order', () => {
    const sydney = { exchangeTimezoneName: 'Australia/Sydney', regularMarketPrice: 507, regularMarketTime: new Date('2026-12-23T03:06Z') }
    const pair = [row('2026-12-22T23:00Z', null), row('2026-12-23T03:06Z', 503, { volume: 9 })]
    for (const rows of [pair, [...pair].reverse()]) {
      expect(dailyCandles(rows, sydney).candles).toEqual([{ time: '2026-12-23', open: 500, high: 510, low: 490, close: 503, volume: 9 }])
    }
  })

  it('an older gap is left out, never filled', () => {
    expect(days([row('2026-12-21T14:30Z', null), row('2026-12-22T14:30Z', 505)], meta)).toEqual(['2026-12-22'])
  })
})

describe('the day of a bar is the day at its exchange', () => {
  it.each([
    ['Sydney in summer', 'Australia/Sydney', '2026-12-21T23:00Z', '2026-12-22'],
    ['Auckland', 'Pacific/Auckland', '2026-12-21T21:00Z', '2026-12-22'],
    ['London in summer', 'Europe/London', '2026-07-01T23:00Z', '2026-07-02'],
    ['New York late in the evening, summer time', 'America/New_York', '2026-10-31T03:30Z', '2026-10-30'],
    ['New York late in the evening, winter time', 'America/New_York', '2026-11-03T04:30Z', '2026-11-02'],
  ])('%s', (_name, exchangeTimezoneName, date, day) => {
    expect(days([row(date)], { exchangeTimezoneName })).toEqual([day])
  })

  it('a future keeps the UTC day: at its exchange two of its bars share one', () => {
    const rows = [row('2026-12-22T05:00Z'), row('2026-12-23T03:16Z')]
    expect(days(rows, { ...NY, instrumentType: 'FUTURE' })).toEqual(['2026-12-22', '2026-12-23'])
  })

  // `timeZone: undefined` means the zone of the machine, and an unknown name throws.
  it.each([undefined, null, '', 'Mars/Olympus', 5])('with time zone %j it is the UTC day', (exchangeTimezoneName) => {
    expect(days([row('2026-12-21T23:59Z'), row('2026-12-23T00:01Z')], { exchangeTimezoneName })).toEqual(['2026-12-21', '2026-12-23'])
  })

  it('a row without a usable date is left out, and the others stay', () => {
    const rows = [row('2026-12-21T14:30Z'), row('never', null), row('never', null, { open: null, high: null, low: null })]
    expect(days(rows, { ...NY, regularMarketPrice: 507, regularMarketTime: new Date('2026-12-22T21:00Z') })).toEqual(['2026-12-21'])
  })

  it('an answer without meta is still read', () => {
    expect(dailyCandles([row('2026-12-21T14:30Z')], undefined)).toMatchObject({ candles: [{ time: '2026-12-21' }], lastTradeDay: null })
  })
})

describe('futures and currencies trade through the night', () => {
  // 18:30 in New York on Tuesday 22 and Sunday 20 December: Wednesday's and Monday's session has begun.
  it.each([
    ['FUTURE', 'America/New_York', '2026-12-22T23:30Z'],
    ['CURRENCY', 'Europe/London', '2026-12-22T22:05Z'],
  ])('%s: the price of the next session never completes a bar', (instrumentType, exchangeTimezoneName, at) => {
    const rows = [row('2026-12-21T05:00Z', 501), row('2026-12-22T05:00Z', null)]
    expect(dailyCandles(rows, { instrumentType, exchangeTimezoneName, regularMarketPrice: 507, regularMarketTime: new Date(at) }))
      .toMatchObject({ candles: [{ time: '2026-12-21', close: 501 }], lastTradeDay: '2026-12-21' })
  })

  it.each([
    ['FUTURE', 'America/New_York', '2026-12-20T23:30Z'],
    ['CURRENCY', 'Europe/London', '2026-12-20T22:05Z'],
  ])('%s: a trade on Sunday evening is not a missing Sunday', (instrumentType, exchangeTimezoneName, at) => {
    const rows = [row('2026-12-17T05:00Z'), row('2026-12-18T05:00Z')]
    expect(dailyCandles(rows, { instrumentType, exchangeTimezoneName, regularMarketPrice: 507, regularMarketTime: new Date(at) }).lastTradeDay)
      .toBe('2026-12-18')
  })

  it('without any bar there is no day either', () => {
    expect(dailyCandles([], { instrumentType: 'FUTURE', regularMarketTime: new Date('2026-12-20T23:30Z') })).toEqual({ candles: [], lastTradeDay: null, missingDay: null })
  })
})

/** Q-242 — measured on five pairs over 494 days, 2026-12-25: such a row closes at the price its day STARTED with. */
describe('a zero is no price', () => {
  const candles = (instrumentType: string, ...zero: Array<Record<string, number>>) =>
    dailyCandles([row('2026-12-22T14:30Z', 1), ...zero.map((over, i) => row(`2026-12-${23 + i}T14:30Z`, 1, over))], { instrumentType, exchangeTimezoneName: 'America/New_York' }).candles

  it('the newest row of a money market fund has an open, high and low of zero: only its close counts', () => {
    expect(candles('MONEYMARKET', { open: 0, high: 0, low: 0 }).at(-1)).toMatchObject({ time: '2026-12-23', open: 1, high: 1, low: 1, close: 1 })
  })

  it.each([
    ['open', { open: 0, high: 3, low: 1 }, { open: 1, high: 3, low: 1 }], ['high', { open: 2, high: 0, low: 1 }, { open: 2, high: 2, low: 1 }], ['low', { open: 2, high: 3, low: 0 }, { open: 2, high: 3, low: 1 }],
  ])('a zero %s alone is replaced, the others stay', (_name, over, shown) => {
    expect(candles('ETF', over).at(-1)).toMatchObject({ ...shown, close: 1 })
  })

  it('a row that closes at zero is no candle', () => {
    expect(candles('ETF', { close: 0 }).map((c) => c.time)).toEqual(['2026-12-22'])
  })

  it('the range of a week and of a day holds its own open and close', () => {
    const rows = [row('2026-12-14T05:00Z', 3, { open: 9, high: 7, low: 5 })]
    const meta = { instrumentType: 'ETF', exchangeTimezoneName: 'America/New_York' }
    expect(periodCandles(rows, meta, '1wk')).toMatchObject([{ open: 9, high: 9, low: 3, close: 3 }])
    expect(dailyCandles(rows, meta).candles).toMatchObject([{ open: 9, high: 9, low: 3, close: 3 }])
  })

  it('a week holds the range of its newest day, as the daily candle shows it', () => {
    const at = '2026-12-15T15:00Z'
    const rows = [row('2026-12-14T05:00Z', 6, { open: 5, high: 7, low: 4 }), row(at, 6, { open: 9, high: 7, low: 5 })]
    const meta = { instrumentType: 'ETF', exchangeTimezoneName: 'America/New_York', regularMarketTime: new Date(at) }
    expect(dailyCandles(rows, meta).candles.at(-1)).toMatchObject({ high: 9, low: 5 })
    expect(periodCandles(rows, meta, '1wk')).toMatchObject([{ open: 5, high: 9, low: 4, close: 6 }])
  })

  it('a day whose high is below its low is no day', () => {
    expect(candles('EQUITY', { high: 490, low: 510 })).toHaveLength(candles('EQUITY', {}).length - 1)
  })

  it('a zero is no price below zero either', () => {
    expect(candles('FUTURE', { open: 0, high: 0, low: 0, close: -7 }).at(-1)).toMatchObject({ open: -7, high: -7, low: -7, close: -7 })
  })

  it('a future may trade below zero', () => {
    expect(candles('FUTURE', { open: 1, high: 2, low: -9, close: -7 }).at(-1)).toMatchObject({ open: 1, high: 2, low: -9, close: -7 })
  })
})

describe('the daily rows of a currency', () => {
  const open = (day: number, at: number, close: number) => row(`2026-12-${day}T00:00Z`, close, { open: at, high: at + 4, low: at - 4 })
  const rows = [open(21, 500, 500.1), open(22, 503, 502.9), open(23, 510, 510.1)]
  const meta = { instrumentType: 'CURRENCY', exchangeTimezoneName: 'Europe/London', regularMarketPrice: 505, regularMarketTime: new Date('2026-12-23T15:00Z') }
  const shown = (over = {}) => dailyCandles(rows, { ...meta, ...over }).candles.map(({ high, low, close }) => ({ high, low, close }))

  it('close where the next day opens, and the newest one at the last price; the range holds the close', () => {
    expect(shown()).toEqual([{ high: 504, low: 496, close: 503 }, { high: 510, low: 499, close: 510 }, { high: 514, low: 505, close: 505 }])
  })

  it('the range does not reach for the close that was replaced', () => {
    const { candles } = dailyCandles([open(21, 500, 480), ...rows.slice(1)], meta)
    expect(candles[0]).toMatchObject({ high: 504, low: 496, close: 503 })
  })

  it.each([
    ['from a later day', { regularMarketTime: new Date('2026-12-24T09:00Z') }], ['missing', { regularMarketPrice: undefined }], ['without a time', { regularMarketTime: undefined }],
  ])('a last price %s says nothing about the newest row', (_name, over) => {
    expect(shown(over).at(-1)).toEqual({ high: 514, low: 506, close: 510.1 })
  })

  it('a future keeps its own closes', () => {
    expect(shown({ instrumentType: 'FUTURE' }).map((c) => c.close)).toEqual([500.1, 502.9, 510.1])
  })
})

describe('dayTiming: is the newest day still trading, and does it end with New York\'s? (Q-203)', () => {
  const period = (start: string, end: string) => ({ currentTradingPeriod: { regular: { start: new Date(start), end: new Date(end) } } })
  const today = period('2026-12-23T14:30Z', '2026-12-23T21:00Z')
  const running = (day: string | undefined, meta: Record<string, unknown> | undefined, now: string) =>
    dayTiming(day, meta, Date.parse(now)).running

  it.each([
    ['before the open the newest day is yesterday\'s, finished', '2026-12-22', { ...NY, ...today }, '2026-12-23T08:46Z', false],
    ['during the session it runs', '2026-12-23', { ...NY, ...today }, '2026-12-23T20:59Z', true],
    ['it still counts as running shortly after the stated close', '2026-12-23', { ...NY, ...today }, '2026-12-23T22:59Z', true],
    ['two hours after it is finished, on the same day', '2026-12-23', { ...NY, ...today }, '2026-12-23T23:00Z', false],
    ['Tokyo is finished while New York still has the same date', '2026-12-23', { exchangeTimezoneName: 'Asia/Tokyo', ...period('2026-12-23T00:00Z', '2026-12-23T06:30Z') }, '2026-12-23T08:46Z', false],
    ['Tokyo runs while New York still has the day before', '2026-12-23', { exchangeTimezoneName: 'Asia/Tokyo', ...period('2026-12-23T00:00Z', '2026-12-23T06:30Z') }, '2026-12-23T03:00Z', true],
    ['Sydney opens on the UTC day before', '2026-12-23', { exchangeTimezoneName: 'Australia/Sydney', ...period('2026-12-22T23:00Z', '2026-12-23T05:12Z') }, '2026-12-22T23:30Z', true],
    ['a future\'s bar can be a day past the period Yahoo names (recorded)', '2026-12-23', { ...NY, instrumentType: 'FUTURE', ...period('2026-12-22T05:00Z', '2026-12-23T04:59Z') }, '2026-12-23T04:52Z', true],
    ['without a trading period, today\'s day may still run', '2026-12-23', NY, '2026-12-23T23:00Z', true],
    ['today being the exchange\'s day, not UTC\'s', '2026-12-22', NY, '2026-12-23T03:00Z', true],
    ['and an earlier one does not', '2026-12-22', NY, '2026-12-23T23:00Z', false],
    ['half a trading period is none', '2026-12-22', { ...NY, currentTradingPeriod: { regular: { start: new Date('2026-12-22T14:30Z') } } }, '2026-12-23T15:00Z', false],
    ['without meta the day is UTC\'s', '2026-12-23', undefined, '2026-12-23T01:00Z', true],
    ['without candles nothing runs', undefined, NY, '2026-12-23T15:00Z', false],
  ])('%s', (_name, day, meta, now, expected) => {
    expect(running(day, meta, now)).toBe(expected)
  })

  it.each([
    ['America/New_York', 'EQUITY', true], ['America/Toronto', 'EQUITY', true], ['America/Sao_Paulo', 'EQUITY', true], ['America/Chicago', 'FUTURE', true],
    ['UTC', 'CRYPTOCURRENCY', true], ['Europe/London', 'CURRENCY', false],
    ['America/Mexico_City', 'EQUITY', true], ['America/Argentina/Buenos_Aires', 'EQUITY', true],
    ['Europe/London', 'EQUITY', false], ['Europe/Berlin', 'EQUITY', false], ['Asia/Tokyo', 'EQUITY', false], ['Australia/Sydney', 'EQUITY', false],
    [undefined, 'EQUITY', false], [undefined, undefined, false],
  ])('%s %s: ends with New York is %s', (exchangeTimezoneName, instrumentType, expected) => {
    expect(dayTiming('2026-12-22', { exchangeTimezoneName, instrumentType }).endsWithNewYork).toBe(expected)
  })
})

/** Q-223 — shapes of 21 US and Canadian symbols and two funds on 2026-12-23, around the US open. */
describe('the day that has no candle', () => {
  const empty = (date: string): YahooChartRow => ({ date: new Date(date), open: null, high: null, low: null, close: null, volume: null })
  const [monday, tuesday, wednesday] = ['2026-12-21T14:30Z', '2026-12-22T14:30Z', '2026-12-23T14:30Z']
  const at = (regularMarketTime: string, over: Record<string, unknown> = {}) => ({ ...NY, regularMarketPrice: 505, regularMarketTime: new Date(regularMarketTime), ...over })
  const FUND = { instrumentType: 'MUTUALFUND', currentTradingPeriod: { regular: { start: new Date(wednesday), end: new Date('2026-12-23T21:00Z') } } }

  it.each([
    ['none is missing', [row(monday), row(tuesday)], at('2026-12-22T21:00Z'), null],
    ['the newest one, completed with the last price, is not missing', [row(monday), row(tuesday, null)], at('2026-12-22T21:00Z'), null],
    ['yesterday, once today trades', [row(monday), empty(tuesday), row(wednesday)], at('2026-12-23T15:00Z'), '2026-12-22'],
    ['yesterday, after today has closed without a close', [row(monday), empty(tuesday), row(wednesday, null)], at('2026-12-23T21:00Z'), '2026-12-22'],
    ['the last trade, when it has no row', [row(monday)], at('2026-12-22T21:00Z'), '2026-12-22'],
    ['the newer of two', [row(monday), empty(tuesday), empty(wednesday)], at('2026-12-23T21:00Z'), '2026-12-23'],
    ['not a day that has not traded yet', [row(monday), row(tuesday), empty(wednesday)], at('2026-12-22T21:00Z'), null],
    ['not a last trade older than the newest candle', [row(monday), row(tuesday)], at('2026-12-18T21:00Z'), null],
    ['not a hole further back', [row('2026-12-17T14:30Z'), empty('2026-12-18T14:30Z'), row(monday), row(tuesday)], at('2026-12-22T21:00Z'), null],
    ['an empty row of a future: it can be a holiday of its own', [row('2026-12-21T00:00Z'), empty('2026-12-22T00:00Z'), row('2026-12-23T00:00Z')], { instrumentType: 'FUTURE' }, null],
    ['an empty Sunday of a market without Sundays', [row('2026-12-18T05:00Z'), empty('2026-12-20T05:00Z'), row('2026-12-21T05:00Z')], at('2026-12-21T21:00Z'), null],
    ['an empty holiday of an index', [row('2026-11-25T14:30Z'), empty('2026-11-26T14:30Z'), row('2026-11-27T14:30Z')], at('2026-11-27T18:00Z', { instrumentType: 'INDEX' }), null],
    ['an empty Sunday of a market that has them', [row('2026-12-13T00:00Z'), row('2026-12-19T00:00Z'), empty('2026-12-20T00:00Z'), row('2026-12-21T00:00Z')], { instrumentType: 'CRYPTOCURRENCY', regularMarketTime: new Date('2026-12-21T12:00Z') }, '2026-12-20'],
    ['no time of a last trade: nothing is claimed', [row(monday), empty(tuesday)], NY, null],
  ])('%s', (_name, rows, meta, missingDay) => {
    expect(dailyCandles(rows, meta).missingDay).toBe(missingDay)
  })

  it.each([
    ['before the open', [row('2026-12-18T14:30Z'), row(monday), empty(tuesday)]],
    ['after the open', [row('2026-12-18T14:30Z'), row(monday), empty(tuesday), empty(wednesday)]],
  ])('a fund\'s price that Yahoo stamps again the next morning is that of the day before: %s', (_name, rows) => {
    expect(dailyCandles(rows, at('2026-12-23T13:07Z', FUND))).toMatchObject({ lastTradeDay: '2026-12-22', missingDay: '2026-12-22' })
  })

  it.each([
    ['a fund\'s price of the evening belongs to its day', FUND, '2026-12-23T01:05Z', '2026-12-22'],
    ['also when Yahoo\'s session is already a later one', FUND, '2026-12-22T01:05Z', '2026-12-21'],
    ['so does one after today\'s close', FUND, '2026-12-23T23:05Z', '2026-12-23'],
    ['a share that trades in the morning trades today', { ...FUND, instrumentType: 'EQUITY' }, '2026-12-23T14:35Z', '2026-12-23'],
  ])('%s', (_name, over, stamp, day) => {
    expect(dailyCandles([row(monday), row(tuesday), row(wednesday)], at(stamp, over)).lastTradeDay).toBe(day)
  })
})
