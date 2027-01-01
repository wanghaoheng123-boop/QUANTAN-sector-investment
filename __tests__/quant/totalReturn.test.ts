/** Q-306 — a fund that pays out 20% of its price has not lost 20%. Every figure here is invented. */
import { describe, expect, it } from 'vitest'
import { withPayouts } from '@/lib/quant/totalReturn'

const DAYS = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16']
const returns = (s: number[]) => s.slice(1).map((v, i) => v / s[i] - 1)

describe('withPayouts', () => {
  it('without a payout the series is the closes', () => {
    expect(withPayouts([100, 101, 99, 98, 99], DAYS, new Map())).toEqual([100, 101, 99, 98, 99])
  })

  it('the return of an ex-day is (close + payout) / close before, and the other days keep theirs', () => {
    const closes = [100, 110, 88, 89, 90]
    const r = returns(withPayouts(closes, DAYS, new Map([['2026-12-14', 22]])))
    expect(r[1]).toBeCloseTo(0, 12)
    expect([r[0], r[2], r[3]].map((x) => x.toFixed(12))).toEqual([returns(closes)[0], returns(closes)[2], returns(closes)[3]].map((x) => x.toFixed(12)))
  })

  it('begins at the first close, and a payout on or before that day changes nothing', () => {
    expect(withPayouts([100, 101], DAYS, new Map([['2026-12-10', 5], ['2026-12-01', 9]]))).toEqual([100, 101])
  })

  it('a payout on a day without a bar belongs to the next bar, and two add up', () => {
    const payouts = new Map([['2026-12-12', 3], ['2026-12-14', 2]])
    expect(returns(withPayouts([100, 100, 95, 95, 95], DAYS, payouts))[1]).toBeCloseTo(0, 12)
  })

  it('a payout after the newest bar waits', () => {
    expect(withPayouts([100, 101], DAYS.slice(0, 2), new Map([['2026-12-14', 5]]))).toEqual([100, 101])
  })
})
