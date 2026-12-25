/**
 * Q-074 — direct unit tests for the untested exports flagged by the
 * 2026-06-03 quant function audit (reviews/FUNCTION-AUDIT-QUANT-2026-06-03.md).
 *
 * Of the 24 flagged exports, 9 gained direct references via
 * __tests__/backtest/mutationHardening.golden.test.ts (Q-075 wave) and
 * signalHelpers.test.ts / frameworks.test.ts. This file covers these:
 * vwapArray, vwapArrayWindow,
 * alignCloses, logReturns, trailingReturn.
 */
import { describe, it, expect } from 'vitest'
import { vwapArray, vwapArrayWindow } from '@/lib/quant/indicators'
import { alignCloses, logReturns, trailingReturn } from '@/lib/quant/relativeStrength'

// ─── VWAP ────────────────────────────────────────────────────────────────────

describe('vwapArray / vwapArrayWindow — exact hand-computed pins', () => {
  // Bar typical prices: (h+l+c)/3 = 101, 104, 98
  const highs = [103, 106, 100]
  const lows = [99, 102, 96]
  const closes = [101, 104, 98]
  const volumes = [100, 200, 300]

  it('anchored at 0: cumulative TPV/vol at each bar', () => {
    const v = vwapArray(highs, lows, closes, volumes)
    expect(v[0]).toBeCloseTo(101, 10)
    expect(v[1]).toBeCloseTo((101 * 100 + 104 * 200) / 300, 10) // 103
    expect(v[2]).toBeCloseTo((101 * 100 + 104 * 200 + 98 * 300) / 600, 10) // 100.5
  })

  it('anchored mid-series: NaN before the anchor, restart after', () => {
    const v = vwapArray(highs, lows, closes, volumes, 1)
    expect(Number.isNaN(v[0])).toBe(true)
    expect(v[1]).toBeCloseTo(104, 10)
    expect(v[2]).toBeCloseTo((104 * 200 + 98 * 300) / 500, 10) // 100.4
  })

  it('out-of-range anchor or zero volume yields NaN', () => {
    expect(vwapArray(highs, lows, closes, volumes, 3).every(Number.isNaN)).toBe(true)
    expect(vwapArray(highs, lows, closes, volumes, -1).every(Number.isNaN)).toBe(true)
    const v = vwapArray(highs, lows, closes, [0, 0, 0])
    expect(v.every(Number.isNaN)).toBe(true)
  })

  it('window wrapper anchors to the last N bars (and clamps to 0)', () => {
    expect(vwapArrayWindow(highs, lows, closes, volumes, 2)).toEqual(
      vwapArray(highs, lows, closes, volumes, 1),
    )
    expect(vwapArrayWindow(highs, lows, closes, volumes, 10)).toEqual(
      vwapArray(highs, lows, closes, volumes, 0),
    )
    expect(vwapArrayWindow(highs, lows, closes, volumes, 0).every(Number.isNaN)).toBe(true)
    expect(vwapArrayWindow([], [], [], [], 5)).toEqual([])
  })
})

// ─── relativeStrength helpers ────────────────────────────────────────────────

describe('alignCloses — date-keyed intersection with positivity filter', () => {
  it('keeps only shared dates with positive closes on both sides', () => {
    const out = alignCloses(
      ['d1', 'd2', 'd3', 'd4'],
      [10, 20, 30, 40],
      ['d2', 'd3', 'd4', 'd5'],
      [2, 0, 4, 5],
    )
    // d1: missing in B; d3: B close 0 filtered; d2/d4 survive
    expect(out).toEqual({ a: [20, 40], b: [2, 4] })
  })

  it('filters non-positive closes on the A side too', () => {
    const out = alignCloses(['d1', 'd2'], [-5, 20], ['d1', 'd2'], [1, 2])
    expect(out).toEqual({ a: [20], b: [2] })
  })
})

describe('logReturns — exact ln ratios, skipping non-positive bars', () => {
  it('computes ln(c_i / c_{i-1}) per bar', () => {
    const r = logReturns([100, 110, 99])
    expect(r).toHaveLength(2)
    expect(r[0]).toBeCloseTo(Math.log(1.1), 12)
    expect(r[1]).toBeCloseTo(Math.log(99 / 110), 12)
  })
  it('skips pairs containing a non-positive close', () => {
    expect(logReturns([100, 0, 110])).toEqual([])
    expect(logReturns([100])).toEqual([])
  })
})

describe('trailingReturn — exact simple return over the last N sessions', () => {
  const closes = [100, 105, 110, 121]
  it('r = last / close[len-1-days] − 1', () => {
    expect(trailingReturn(closes, 2)).toBeCloseTo(121 / 105 - 1, 12)
    expect(trailingReturn(closes, 3)).toBeCloseTo(0.21, 12)
  })
  it('null when history is short (needs days+1) or base is non-positive', () => {
    expect(trailingReturn(closes, 4)).toBeNull()
    expect(trailingReturn([0, 100, 110], 2)).toBeNull()
  })
})
