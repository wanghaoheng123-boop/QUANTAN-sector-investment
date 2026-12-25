/**
 * Q-074 — direct unit tests for the untested exports flagged by the
 * 2026-06-03 quant function audit (reviews/FUNCTION-AUDIT-QUANT-2026-06-03.md).
 *
 * Of the 24 flagged exports, 9 gained direct references via
 * __tests__/backtest/mutationHardening.golden.test.ts (Q-075 wave) and
 * signalHelpers.test.ts / frameworks.test.ts. This file covers these:
 * rollingVwapArray (it replaced vwapArray and vwapArrayWindow, Q-250),
 * alignCloses, logReturns, trailingReturn.
 */
import { describe, it, expect } from 'vitest'
import { rollingVwapArray } from '@/lib/quant/indicators'
import { alignCloses, logReturns, trailingReturn } from '@/lib/quant/relativeStrength'

// ─── VWAP ────────────────────────────────────────────────────────────────────

describe('rollingVwapArray — exact hand-computed pins (Q-250)', () => {
  // Typical prices (h+l+c)/3 = 101, 104, 98: none is the close, so a VWAP of closes fails.
  const highs = [104, 106, 99]
  const lows = [100, 103, 95]
  const closes = [99, 103, 100]
  const volumes = [10, 20, 30]

  it('weights each bar of the window by its volume, NaN before the window is full', () => {
    const v = rollingVwapArray(highs, lows, closes, volumes, 2)
    expect(v[0]).toBeNaN()
    expect(v[1]).toBeCloseTo((101 * 10 + 104 * 20) / 30, 12)
    expect(v[2]).toBeCloseTo((104 * 20 + 98 * 30) / 50, 12)
  })

  it('does not move when older bars are added', () => {
    const more = rollingVwapArray([900, ...highs], [800, ...lows], [850, ...closes], [1e6, ...volumes], 2)
    expect(more.slice(2)).toEqual(rollingVwapArray(highs, lows, closes, volumes, 2).slice(1))
  })

  it('gives no value without volume, without enough bars or for a period of 0', () => {
    expect(rollingVwapArray(highs, lows, closes, [10, 0, 0], 2)[2]).toBeNaN()
    expect(rollingVwapArray(highs, lows, closes, volumes, 4).every(Number.isNaN)).toBe(true)
    expect(rollingVwapArray(highs, lows, closes, volumes, 0).every(Number.isNaN)).toBe(true)
    expect(rollingVwapArray([], [], [], [], 2)).toEqual([])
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
