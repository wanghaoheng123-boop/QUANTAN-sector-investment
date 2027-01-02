/** Q-311 — a year of payouts. The amounts are invented. */
import { describe, expect, it } from 'vitest'
import { paidInAYear } from '@/lib/data/yahooBars'

const DAY = 86_400_000
const today = '2027-01-02'
/** The newest daily bar. */
const last = { time: today, close: 10 }
/** Payouts of 1, so many days ago. */
const ago = (...days: number[]) => new Map(days.map((d) => [new Date(Date.parse(today) - d * DAY).toISOString().slice(0, 10), 1]))

describe('paidInAYear', () => {
  it('adds what was paid, and says from when to when', () => {
    expect(paidInAYear(new Map([['2026-12-01', 0.25], ['2026-06-01', 2], ['2024-06-01', 9]]), last)).toEqual({ ofPrice: 0.225, days: 2, from: '2026-06-01', to: '2026-12-01' })
  })

  // The days of a payout drift from year to year. On 355 to 371 days ago lies the one that the newest has replaced, or that the next will.
  it.each([
    ['a quarter that came early: a plain 365 days hold five', [1, 91, 182, 273, 364], 4],
    ['a quarter that is late: a plain 365 days hold three', [98, 189, 280, 371], 4],
    ['twelve months', [3, 33, 64, 94, 125, 155, 186, 217, 247, 278, 309, 339, 367], 12],
    ['a year', [20, 384], 1],
    ['a year, and the next one is late', [380], 1],
    ['two halves', [60, 240, 424], 2],
    // The page names both days, so that the reader sees a payout of the year before.
    ['a year, and this one came two weeks early', [20, 370], 2],
  ])('%s', (_name, when, days) => {
    expect(paidInAYear(ago(...when), last)).toMatchObject({ ofPrice: days / 10, days })
  })

  it('a share that has stopped paying runs out', () => {
    expect(paidInAYear(ago(300, 391, 482, 573), last)?.days).toBe(1)
    expect(paidInAYear(ago(391, 482), last)).toBeNull()
    expect(paidInAYear(new Map(), last)).toBeNull()
  })

  it('a day after the newest price is left out: that price still holds the payout', () => {
    expect(paidInAYear(ago(-1, 0, 91), last)).toMatchObject({ days: 2, to: today })
  })

  it('the order of the days does not matter', () => {
    expect(paidInAYear(ago(364, 91, 1, 273, 182), last)).toEqual(paidInAYear(ago(1, 91, 182, 273, 364), last))
  })
})
