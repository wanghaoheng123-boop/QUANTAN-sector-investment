/**
 * Q-189: a percent change is measured from the prior close, and the prior close is the
 * price minus the change. All numbers here are invented; each expected value is worked
 * out by hand from the prior close named in the test.
 */
import { describe, expect, it } from 'vitest'
import { normalizedChangePercent } from '@/lib/yahooQuoteFields'

describe('normalizedChangePercent', () => {
  it('without a percent from Yahoo, divides the change by the prior close', () => {
    expect(normalizedChangePercent(null, 10, 110)).toBeCloseTo(10, 12) // from 100
    expect(normalizedChangePercent(undefined, -50, 50)).toBeCloseTo(-50, 12) // from 100
    expect(normalizedChangePercent(null, 0, 80)).toBe(0) // unchanged is a measured 0
  })

  it("keeps Yahoo's own percent when it is already in percent form", () => {
    expect(normalizedChangePercent(1.6, 1.6, 101.6)).toBe(1.6)
    expect(normalizedChangePercent(0.3, 0.6, 200.6)).toBe(0.3) // a small move is not a decimal
    expect(normalizedChangePercent(-60, -60, 40)).toBe(-60)
  })

  it('scales a decimal answer up', () => {
    expect(normalizedChangePercent(0.016, 1.6, 101.6)).toBeCloseTo(1.6, 12)
    expect(normalizedChangePercent(-0.6, -60, 40)).toBeCloseTo(-60, 12)
  })

  it('a collapse of 99% is not read as a decimal and shown as -9900%', () => {
    // From 100 to 1. Measured on today's price the move looks like -9900%, which is
    // nearer to 100 times Yahoo's -99 than to -99 itself.
    expect(normalizedChangePercent(-99, -99, 1)).toBe(-99)
    expect(normalizedChangePercent(-0.99, -99, 1)).toBeCloseTo(-99, 12)
  })

  it('has no percent of its own when the prior close is zero or below', () => {
    expect(normalizedChangePercent(null, 10, 10)).toBeNull()
    expect(normalizedChangePercent(100, 0.3, 0.1 + 0.2)).toBe(100) // from 5e-17, which is a zero
    expect(normalizedChangePercent(null, 48, 10)).toBeNull() // from -38, as oil in April 2020
    expect(normalizedChangePercent(12, 48, 10)).toBe(12) // Yahoo's own answer is all there is
  })

  it('without a price or a change, passes on what Yahoo sent, and null when it sent nothing', () => {
    expect(normalizedChangePercent(2.3, null, 100)).toBe(2.3)
    expect(normalizedChangePercent(2.3, 2.3, null)).toBe(2.3)
    expect(normalizedChangePercent(2.3, 2.3, 0)).toBe(2.3)
    expect(normalizedChangePercent(null, -50, 0)).toBeNull() // a missing price, not a fall of 100%
    expect(normalizedChangePercent(Number.NaN, Number.NaN, 100)).toBeNull()
    expect(normalizedChangePercent(null, null, 100)).toBeNull()
  })
})
