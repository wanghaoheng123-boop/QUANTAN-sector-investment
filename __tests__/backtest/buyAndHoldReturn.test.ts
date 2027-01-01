import { describe, it, expect } from 'vitest'
import { computeBuyAndHoldReturn } from '@/lib/backtest/engine'
import type { OhlcvRow } from '@/lib/backtest/engine'

describe('computeBuyAndHoldReturn (Q-021)', () => {
  it('matches price-only return without dividends', () => {
    const rows: OhlcvRow[] = [
      { time: 1, open: 100, high: 100, low: 100, close: 100, volume: 1 },
      { time: 2, open: 110, high: 110, low: 110, close: 110, volume: 1 },
    ]
    expect(computeBuyAndHoldReturn(rows)).toBeCloseTo(0.1, 6)
  })

  it('reinvests optional dividends', () => {
    const rows: OhlcvRow[] = [
      { time: 1, open: 100, high: 100, low: 100, close: 100, volume: 1 },
      { time: 2, open: 100, high: 100, low: 100, close: 100, volume: 1, dividend: 2 },
      { time: 3, open: 105, high: 105, low: 105, close: 105, volume: 1 },
    ]
    const r = computeBuyAndHoldReturn(rows)
    expect(r).toBeGreaterThan(0.05)
  })
})
