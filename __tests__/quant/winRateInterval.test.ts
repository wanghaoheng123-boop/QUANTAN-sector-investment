/**
 * Q-167 U3 — a win-rate interval that does not pretend clustered trades are
 * independent (QV-2). Wilson (1927) on a Kish (1965) effective sample.
 */
import { describe, expect, it } from 'vitest'
import {
  wilsonInterval,
  clusteredWinRateInterval,
  monthClusterSizes,
} from '@/lib/quant/winRateInterval'

describe('wilsonInterval (Wilson 1927)', () => {
  it('matches the textbook 95% interval for 5 of 10', () => {
    const { lo, hi } = wilsonInterval(5, 10)
    expect(lo).toBeCloseTo(0.2366, 4)
    expect(hi).toBeCloseTo(0.7634, 4)
  })

  it('stays inside [0, 1] at the boundaries', () => {
    const zero = wilsonInterval(0, 10)
    expect(zero.lo).toBe(0)
    expect(zero.hi).toBeCloseTo(0.2775, 4)
    const all = wilsonInterval(10, 10)
    expect(all.hi).toBeCloseTo(1, 12)
    expect(all.lo).toBeCloseTo(0.7225, 4)
  })

  it('accepts a fractional (effective) sample size and widens as it shrinks', () => {
    const full = wilsonInterval(60, 100)
    const eff = wilsonInterval(60, 100, 40)
    expect(eff.hi - eff.lo).toBeGreaterThan(full.hi - full.lo)
  })
})

describe('monthClusterSizes', () => {
  it('counts entries per calendar month', () => {
    expect(monthClusterSizes(['2025-03-03', '2025-03-31', '2025-04-01', '2024-03-15']).sort())
      .toEqual([1, 1, 2])
  })
})

describe('clusteredWinRateInterval (Kish 1965 design effect)', () => {
  it('is strictly wider than plain Wilson when trades share calendar months', () => {
    const r = clusteredWinRateInterval({ wins: 12, n: 20, clusterSizes: [5, 5, 5, 5], rho: 0.3 })
    expect(r).not.toBeNull()
    expect(r!.nEff).toBeLessThan(20)
    expect(r!.lo).not.toBeNull()
    expect(r!.lo!).toBeLessThan(r!.iidLo)
    expect(r!.hi!).toBeGreaterThan(r!.iidHi)
    // DEFF = 1 + (m̄ - 1)ρ = 1 + 4 × 0.3
    expect(r!.designEffect).toBeCloseTo(2.2, 12)
    expect(r!.nEff).toBeCloseTo(20 / 2.2, 12)
  })

  it('equals plain Wilson when each trade is in its own month', () => {
    const r = clusteredWinRateInterval({ wins: 12, n: 20, clusterSizes: Array(20).fill(1), rho: 0.3 })
    expect(r!.nEff).toBe(20)
    expect(r!.lo).toBe(r!.iidLo)
    expect(r!.hi).toBe(r!.iidHi)
  })

  it('an unknown correlation with shared months is MISSING, not silently iid', () => {
    const r = clusteredWinRateInterval({ wins: 12, n: 20, clusterSizes: [10, 10], rho: null })
    expect(r!.iidLo).toBeGreaterThan(0)
    expect(r!.lo).toBeNull()
    expect(r!.hi).toBeNull()
    expect(r!.nEff).toBeNull()
  })

  it('a negative correlation cannot narrow the interval (DEFF clamps at 1)', () => {
    const r = clusteredWinRateInterval({ wins: 12, n: 20, clusterSizes: [10, 10], rho: -0.5 })
    expect(r!.nEff).toBe(20)
    expect(r!.lo).toBe(r!.iidLo)
  })

  it('no trades → null', () => {
    expect(clusteredWinRateInterval({ wins: 0, n: 0, clusterSizes: [], rho: 0.3 })).toBeNull()
  })

  it('rejects cluster sizes that do not sum to n', () => {
    expect(() => clusteredWinRateInterval({ wins: 1, n: 3, clusterSizes: [1, 1], rho: 0.3 })).toThrow(RangeError)
  })
})
