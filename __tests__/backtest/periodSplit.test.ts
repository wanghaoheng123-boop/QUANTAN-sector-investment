/**
 * Q-139 — the Analysis tab's period split (lib/backtest/periodSplit.ts).
 *
 * MIGRATION (Q-143, 2026-12-05): the split takes the strategy's equity, its
 * position value and the instrument's buy-and-hold curve, because the period
 * Sharpe is now the excess return on invested capital beside B&H. These
 * tests were written against `splitIntoPeriods(curve, …)`; each now passes a
 * fully-invested series (position value = equity, B&H = the same curve) where
 * the old single-curve semantics are what is being pinned.
 */
import { describe, expect, it } from 'vitest'
import { splitIntoPeriods, type PeriodSeries } from '@/lib/backtest/periodSplit'

const growth = (n: number, daily: number) => Array.from({ length: n }, (_, i) => 100_000 * (1 + daily) ** i)
const invested = (curve: number[]): PeriodSeries => ({ equity: curve, positionValue: curve, bnh: curve })

describe('splitIntoPeriods', () => {
  it('the periods chain to the whole: no return between periods is dropped', () => {
    const curve = growth(1000, 0.0004).map((v, i) => v * (1 + 0.01 * Math.sin(i / 7)))
    const ps = splitIntoPeriods(invested(curve), 252, 0.045)
    expect(ps).toHaveLength(4)
    const chained = ps.reduce((acc, p) => acc * (1 + p.totalReturn), 1) - 1
    const whole = curve[curve.length - 1] / curve[0] - 1
    expect(chained).toBeCloseTo(whole, 12)
  })

  it('annualises on the instrument calendar it is given', () => {
    const curve = growth(1000, 0.0004)
    const eq = splitIntoPeriods(invested(curve), 252, 0)[0]
    const crypto = splitIntoPeriods(invested(curve), 365, 0)[0]
    expect(eq.annualizedReturn).toBeCloseTo((1.0004 ** 249) ** (252 / 249) - 1, 10)
    expect(crypto.annualizedReturn as number).toBeGreaterThan(eq.annualizedReturn as number)
  })

  it('a flat (all-cash) period has no Sharpe rather than ±Infinity', () => {
    const curve = [...growth(500, 0.001), ...Array.from({ length: 500 }, () => 200_000)]
    // Invested for the first half, all cash (position value 0) for the second.
    const pv = curve.map((v, i) => (i < 500 ? v : 0))
    const bnh = curve.map((_, i) => 100 * (1 + 0.0005 * Math.sin(i / 3)) * 1.0003 ** i)
    const ps = splitIntoPeriods({ equity: curve, positionValue: pv, bnh }, 252, 0.045)
    expect(ps[3].sharpe).toBeNull()
    expect(ps[3].comparatorSharpe).toBeNull() // reported together or not at all
    expect(ps[3].totalReturn).toBe(0)
    expect(ps[3].avgGrossExposure).toBe(0)
  })

  it('Q-143: an idle period is not charged the risk-free rate, and each Sharpe carries its B&H pair', () => {
    // 2% of equity in a sleeve that earns B&H's noisy return; 98% idle cash.
    const n = 1000
    const R = Array.from({ length: n }, (_, i) => 0.0004 + 0.01 * Math.sin(i * 1.7) * Math.cos(i / 11))
    const bnh = R.reduce<number[]>((acc, r, i) => { acc.push(i === 0 ? 100 : acc[i - 1] * (1 + r)); return acc }, [])
    const eq = [100_000]
    const pv = [2_000]
    for (let i = 1; i < n; i++) {
      const v = pv[i - 1] * (1 + R[i])
      eq.push(98_000 + v)
      pv.push(v)
    }
    const ps = splitIntoPeriods({ equity: eq, positionValue: pv, bnh }, 252, 0.045)
    for (const p of ps) {
      expect(p.sharpe).not.toBeNull()
      expect(p.comparatorSharpe).not.toBeNull()
      // Q-143 R1: which estimate each headline is travels with it.
      expect(['iid', 'lo']).toContain(p.sharpeBasisKind)
      expect(['iid', 'lo']).toContain(p.comparatorBasisKind)
      expect(p.sharpeDiffSE).not.toBeNull()
      expect(p.avgGrossExposure!).toBeGreaterThan(0.015)
      // The sleeve IS the B&H position scaled down, so on invested capital the
      // two Sharpes agree closely. (Not a z bound: the series are ~perfectly
      // correlated, so the Memmel SE is tiny and any drift in w registers.)
      expect(Math.abs(p.sharpeDiff!)).toBeLessThan(0.1)
    }
    // The idle-cash hurdle it replaces puts the same sleeve far below B&H.
    const r = eq.slice(1).map((v, i) => v / eq[i] - 1)
    const m = r.reduce((a, b) => a + b, 0) / r.length
    const sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1))
    expect(((m - 0.045 / 252) / sd) * Math.sqrt(252)).toBeLessThan(ps[0].comparatorSharpe! - 1)
  })

  it('returns nothing for a curve too short to split', () => {
    expect(splitIntoPeriods(invested(growth(40, 0.001)), 252, 0.045)).toEqual([])
  })
})
