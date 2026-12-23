// @vitest-environment jsdom
/**
 * Q-202 — the US market is shut on its holidays and closes early on up to three days a year.
 * Without that, every US price on the site read "stale" from a holiday until the next open.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { isMarketOpen, lastSessionDateYmd } from '@/lib/api/marketHours'
import { classifyFreshness } from '@/lib/data/freshness'
import MarketStatus from '@/components/MarketStatus'
import aapl from '@/scripts/backtestData/AAPL.json'

const DAY = 86_400_000
const days = (from: string, to: string) => {
  const out: string[] = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}
const isWeekday = (day: string) => ![0, 6].includes(new Date(day).getUTCDay())
/** 15:00 UTC is 10:00 or 11:00 in New York, 19:00 UTC is 14:00 or 15:00. */
const openInTheMorning = (day: string) => isMarketOpen(new Date(`${day}T15:00:00Z`))
const openAtTwo = (day: string) => isMarketOpen(new Date(`${day}T19:00:00Z`))

describe('the calendar the NYSE publishes for 2026 to 2028 (nyse.com/trade/hours-calendars, read 2026-12-23)', () => {
  const weekdays = days('2026-01-01', '2028-12-31').filter(isWeekday)

  it('is shut on these weekdays and no others', () => {
    expect(weekdays.filter((day) => !openInTheMorning(day))).toEqual([
      '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
      '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
      '2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19', '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25',
    ])
  })

  it('closes early on these days and no others', () => {
    expect(weekdays.filter((day) => openInTheMorning(day) && !openAtTwo(day))).toEqual(['2026-11-27', '2026-12-24', '2027-11-26', '2028-07-03', '2028-11-24'])
  })
})

it('only the day after Thanksgiving is short, also when that is the 23rd and the 30th is a Friday (2029)', () => {
  expect(['2029-11-16', '2029-11-23', '2029-11-30'].map(openAtTwo)).toEqual([true, false, true])
})

it('has a session on every day the committed price history has a price for', () => {
  const traded = aapl.candles.map(({ time }) => new Date(time * 1000).toISOString().slice(0, 10))
  expect(traded.length).toBeGreaterThan(1000)
  expect(traded.filter((day) => !openInTheMorning(day))).toEqual([])
})

it.each(['UTC', 'Asia/Singapore', 'America/Los_Angeles', 'Pacific/Kiritimati'])('names the same day on a machine in %s', (zone) => {
  const before = process.env.TZ
  process.env.TZ = zone
  try {
    expect(['2026-12-24T14:29Z', '2026-12-24T14:30Z', '2026-12-26T04:59Z', '2026-12-28T05:01Z'].map((now) => lastSessionDateYmd(new Date(now))))
      .toEqual([20261223, 20261224, 20261224, 20261224])
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

it('a price from Christmas Eve is "at close" until the next open, not stale', () => {
  const quoteTime = Date.parse('2026-12-24T18:00:00Z') // 13:00 in New York, the early close
  const kind = (now: string) => classifyFreshness({ quoteTime, now: Date.parse(now), calendar: 'us-equity' }).kind
  for (const now of ['2026-12-24T18:30Z', '2026-12-25T16:00Z', '2026-12-26T16:00Z', '2026-12-28T14:29Z']) expect(kind(now), now).toBe('atClose')
  expect(kind('2026-12-28T14:30Z')).toBe('stale')
})

describe('the pill in the header', () => {
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it.each([
    ['2026-12-23T08:59Z', 'Closed', 'before 04:00'],
    ['2026-12-23T09:00Z', 'Pre-Market', 'from 04:00'],
    ['2026-12-23T14:29Z', 'Pre-Market', 'until 09:30'],
    ['2026-12-23T14:30Z', 'Regular Trading Hours', 'from 09:30'],
    ['2026-12-23T20:59Z', 'Regular Trading Hours', 'until 16:00'],
    ['2026-12-23T21:00Z', 'After-Hours', 'from 16:00'],
    ['2026-12-24T00:59Z', 'After-Hours', 'until 20:00'],
    ['2026-12-24T01:00Z', 'Closed', 'from 20:00'],
    ['2026-12-24T17:59Z', 'Regular Trading Hours', 'until 13:00 on Christmas Eve'],
    ['2026-12-24T18:00Z', 'After-Hours', 'from 13:00 on Christmas Eve'],
    ['2026-12-24T22:00Z', 'Closed', 'from 17:00 on Christmas Eve'],
    ['2026-12-25T15:00Z', 'Closed', 'on Christmas Day'],
    ['2026-12-26T15:00Z', 'Closed', 'on a Saturday'],
  ])('%s reads %s (%s)', (now, name) => {
    vi.useFakeTimers({ now: new Date(now) })
    render(<MarketStatus />)
    expect(screen.getByRole('status')).toHaveAccessibleName(new RegExp(`arket status: ${name}$`))
  })

  it('changes by itself at the early close, is green only while the market is open, and its tooltip knows half days', () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T17:59:30Z') })
    render(<MarketStatus />)
    const pill = screen.getByRole('status')
    expect(pill).toHaveTextContent('RTH')
    expect(pill.className).toMatch(/emerald/)
    expect(pill.title).toMatch(/half days.*1:00 PM.*5:00 PM/)
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(pill).toHaveTextContent('AH')
    act(() => { vi.advanceTimersByTime(4 * 3_600_000) })
    expect(pill).toHaveTextContent('CLOSED')
    expect(pill.outerHTML).not.toMatch(/emerald|pulse/)
  })
})
