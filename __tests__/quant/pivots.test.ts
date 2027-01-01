import { describe, it, expect } from 'vitest'
import { classicPivots } from '@/lib/quant/pivots'

/**
 * Tests for lib/quant/pivots.ts
 *
 * Covers:
 *  - classicPivots: formula correctness against a hand-computed reference
 *    from Murphy (1999, *Technical Analysis of the Financial Markets*, p. 290).
 */

describe('classicPivots', () => {
  // Reference example: H=110, L=95, C=105
  // P  = (110 + 95 + 105) / 3 = 103.333...
  // R1 = 2*P - L = 206.666... - 95 = 111.666...
  // S1 = 2*P - H = 206.666... - 110 = 96.666...
  // R2 = P + (H-L) = 103.333... + 15 = 118.333...
  // S2 = P - (H-L) = 103.333... - 15 = 88.333...
  // R3 = H + 2*(P - L) = 110 + 2 * (103.333... - 95) = 110 + 16.666... = 126.666...
  // S3 = L - 2*(H - P) = 95 - 2 * (110 - 103.333...) = 95 - 13.333... = 81.666...
  it('matches hand-computed reference values', () => {
    const r = classicPivots(110, 95, 105)
    expect(r.pivot).toBeCloseTo(103.3333, 3)
    expect(r.r1).toBeCloseTo(111.6667, 3)
    expect(r.s1).toBeCloseTo(96.6667, 3)
    expect(r.r2).toBeCloseTo(118.3333, 3)
    expect(r.s2).toBeCloseTo(88.3333, 3)
    expect(r.r3).toBeCloseTo(126.6667, 3)
    expect(r.s3).toBeCloseTo(81.6667, 3)
  })

  it('preserves pivot ordering: S3 < S2 < S1 < P < R1 < R2 < R3', () => {
    const r = classicPivots(120, 80, 100)
    expect(r.s3).toBeLessThan(r.s2)
    expect(r.s2).toBeLessThan(r.s1)
    expect(r.s1).toBeLessThan(r.pivot)
    expect(r.pivot).toBeLessThan(r.r1)
    expect(r.r1).toBeLessThan(r.r2)
    expect(r.r2).toBeLessThan(r.r3)
  })

  it('symmetric range: H-L=range, R2-S2 = 2*range', () => {
    const r = classicPivots(110, 90, 100)
    expect(r.r2 - r.s2).toBeCloseTo(2 * (110 - 90), 6)
  })

  it('handles inside-day with H = L (degenerate but legal)', () => {
    const r = classicPivots(100, 100, 100)
    expect(r.pivot).toBe(100)
    expect(r.r1).toBe(100)
    expect(r.s1).toBe(100)
    expect(r.r2).toBe(100)
    expect(r.s2).toBe(100)
  })
})
