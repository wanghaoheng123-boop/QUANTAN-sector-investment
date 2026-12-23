/**
 * Q-167 U4 — how much of the capital the strategy actually puts at risk (EX-2).
 * Return, drawdown and "excess vs B&H" are all measured on capital that is
 * mostly idle; this profile states how idle.
 */
import { describe, expect, it } from 'vitest'
import { exposureProfile } from '@/lib/backtest/exposure'

describe('exposureProfile', () => {
  it('one 15% trade held 60 of 1,000 marks → average gross exposure ≈ 0.009', () => {
    const equity = Array(1000).fill(100_000)
    const positionValue = Array.from({ length: 1000 }, (_, i) => (i >= 300 && i < 360 ? 15_000 : 0))
    const p = exposureProfile(equity, positionValue)
    expect(p).not.toBeNull()
    expect(p!.avgGross).toBeCloseTo(0.009, 12)
    expect(p!.maxGross).toBeCloseTo(0.15, 12)
    expect(p!.timeInMarket).toBeCloseTo(0.06, 12)
    expect(p!.avgDeployed).toBeCloseTo(900, 9)
    expect(p!.maxDeployed).toBe(15_000)
    expect(p!.marks).toBe(1000)
  })

  it('measures each mark against that mark\'s own equity', () => {
    const p = exposureProfile([100, 200], [50, 50])
    expect(p!.avgGross).toBeCloseTo((0.5 + 0.25) / 2, 12)
    expect(p!.maxGross).toBeCloseTo(0.5, 12)
  })

  it('fails closed on mismatched, empty or non-positive input', () => {
    expect(exposureProfile([], [])).toBeNull()
    expect(exposureProfile([1, 2], [0])).toBeNull()
    expect(exposureProfile([100, 0], [0, 0])).toBeNull()
    expect(exposureProfile([100, Number.NaN], [0, 0])).toBeNull()
    expect(exposureProfile([100, 100], [0, Number.NaN])).toBeNull()
  })
})
