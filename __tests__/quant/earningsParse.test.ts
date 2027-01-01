import { describe, it, expect } from 'vitest'
import { parseEarningsSnapshot } from '@/lib/quant/earningsParse'

const NOW = new Date('2026-12-23T15:00:00Z')
const NONE = { nextEarningsDate: null, nextEarningsIsEstimate: false, lastQuarterEnd: null, lastEPSActual: null, lastEPSEstimate: null, epsCurrency: null, lastSurprisePct: null }

/** The shape yahoo-finance2 returns, measured 2026-12-23 on 28 symbols: dates are Dates, figures are numbers, the oldest quarter is first. Invented figures. */
const row = (period: string, day: string, epsActual: unknown, epsEstimate: unknown) => ({ period, quarter: new Date(day), epsActual, epsEstimate })
const year = [
  row('-4q', '2025-12-31', 1, 2),
  row('-3q', '2026-03-31', 1.1, 1),
  row('-2q', '2026-06-30', 1.2, 1),
  row('-1q', '2026-09-30', 1.3, 1),
]
const history = (rows: unknown) => parseEarningsSnapshot({ earningsHistory: { history: rows } }, NOW)
const next = (earningsDate: unknown, isEarningsDateEstimate?: boolean) =>
  parseEarningsSnapshot({ calendarEvents: { earnings: { earningsDate, isEarningsDateEstimate } } }, NOW)

describe('the last reported quarter', () => {
  it('is the newest one, not the one a year ago that Yahoo lists first', () => {
    const last = { ...NONE, lastQuarterEnd: '2026-09-30', lastEPSActual: 1.3, lastEPSEstimate: 1, lastSurprisePct: expect.closeTo(30, 10) }
    expect(history(year)).toEqual(last)
    expect(history([...year].reverse())).toEqual(last)
  })

  it('has an actual figure: a quarter that has only an estimate is not reported', () => {
    expect(history([...year, row('0q', '2026-12-31', undefined, 1.4)])).toMatchObject({ lastQuarterEnd: '2026-09-30', lastEPSActual: 1.3 })
    expect(history([row('-1q', '2026-09-30', NaN, 1)])).toEqual(NONE)
  })

  it('without an estimate, or with one of zero, has no surprise', () => {
    expect(history([row('-1q', '2026-09-30', 1.5, undefined)])).toMatchObject({ lastEPSActual: 1.5, lastEPSEstimate: null, lastSurprisePct: null })
    expect(history([row('-1q', '2026-09-30', 0.05, 0)])).toMatchObject({ lastEPSEstimate: 0, lastSurprisePct: null })
  })

  it('a loss smaller than expected is a positive surprise', () => {
    expect(history([row('-1q', '2026-09-30', -0.1, -0.2)]).lastSurprisePct).toBeCloseTo(50, 10)
  })
})

describe('the next earnings date', () => {
  it('is the date Yahoo gives, marked when Yahoo estimates it', () => {
    expect(next([new Date('2027-01-28T21:00:00Z')], true)).toEqual({ ...NONE, nextEarningsDate: '2027-01-28', nextEarningsIsEstimate: true })
    expect(next([new Date('2027-01-28T21:00:00Z')], false)).toMatchObject({ nextEarningsDate: '2027-01-28', nextEarningsIsEstimate: false })
  })

  it('is not over: today counts, yesterday does not', () => {
    expect(next([new Date('2026-12-23T13:30:00Z')])).toMatchObject({ nextEarningsDate: '2026-12-23' })
    expect(next([new Date('2026-12-22T21:00:00Z')], true)).toEqual(NONE)
  })

  it('is the first of a range', () => {
    expect(next([new Date('2027-01-25T10:00:00Z'), new Date('2027-01-29T10:00:00Z')])).toMatchObject({ nextEarningsDate: '2027-01-25' })
  })
})

it.each([
  ['nothing', {}],
  ['nulls', { calendarEvents: null, earningsHistory: null }],
  ['text', { calendarEvents: 'x', earningsHistory: 'x' }],
  ['empty lists', { calendarEvents: { earnings: { earningsDate: [] } }, earningsHistory: { history: [] } }],
  ['rows without dates', { calendarEvents: { earnings: { earningsDate: [null, new Date(NaN)] } }, earningsHistory: { history: [null, row('-1q', 'x', 1, 1)] } }],
])('%s: no figures and no error', (_name, summary) => {
  expect(parseEarningsSnapshot(summary, NOW)).toEqual(NONE)
})
