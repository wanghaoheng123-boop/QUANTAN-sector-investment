import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  meanClusterSize,
  designEffect,
  effectiveSampleSize,
  correlation,
  meanPairwiseCorrelation,
  tradingDayOrdinals,
  holdingPeriodBlockSizes,
} from '@/lib/quant/effectiveSampleSize'
import { deflatedSharpe, probabilisticSharpe } from '@/lib/quant/deflatedSharpe'

describe('meanClusterSize — SIZE-WEIGHTED, not the plain mean', () => {
  it('weights by size, so large clusters dominate as they should', () => {
    // Plain mean of [1,1,10] is 4; size-weighted is (1+1+100)/12 = 8.5.
    // With unequal clusters the plain mean UNDERSTATES the design effect,
    // because most observations live in the large clusters.
    expect(meanClusterSize([1, 1, 10])).toBeCloseTo(8.5, 6)
  })

  it('equals the common size when clusters are equal', () => {
    expect(meanClusterSize([4, 4, 4])).toBeCloseTo(4, 10)
  })

  it('ignores empty clusters rather than counting them as zero', () => {
    expect(meanClusterSize([0, 5, 5])).toBeCloseTo(5, 10)
  })

  it('returns 0 for no clusters, so callers must fail rather than divide', () => {
    expect(meanClusterSize([])).toBe(0)
  })
})

describe('designEffect — may only ever shrink the sample', () => {
  it('is 1 when observations are uncorrelated', () => {
    expect(designEffect(10, 0)).toBeCloseTo(1, 10)
  })

  it('is 1 for singleton clusters however correlated', () => {
    expect(designEffect(1, 0.9)).toBeCloseTo(1, 10)
  })

  it('matches Kish: 1 + (m-1)*rho', () => {
    expect(designEffect(9.16, 0.2494)).toBeCloseTo(1 + 8.16 * 0.2494, 6)
  })

  it('clamps NEGATIVE rho to zero — clustering must never add information', () => {
    // A diversifying cluster would otherwise produce DEFF < 1 and an n_eff
    // LARGER than n, i.e. a correction that flatters. Not permitted.
    expect(designEffect(10, -0.5)).toBe(1)
  })

  it('is 1 on non-finite input rather than propagating NaN', () => {
    expect(designEffect(NaN, 0.3)).toBe(1)
    expect(designEffect(10, NaN)).toBe(1)
  })
})

describe('effectiveSampleSize', () => {
  it('never exceeds n', () => {
    expect(effectiveSampleSize(345, 1, 0)).toBe(345)
    expect(effectiveSampleSize(345, 10, -1)).toBe(345)
  })

  it('shrinks by the design effect', () => {
    expect(effectiveSampleSize(345, 9.16, 0.2494)).toBeCloseTo(345 / (1 + 8.16 * 0.2494), 4)
  })

  it('reproduces the published figure: n=345 -> n_eff ~ 114', () => {
    expect(Math.round(effectiveSampleSize(345, 9.16, 0.2494))).toBe(114)
  })

  it('never returns below 2, since PSR needs T >= 2', () => {
    expect(effectiveSampleSize(5, 100, 1)).toBe(2)
  })
})

describe('correlation', () => {
  it('is 1 for a perfectly increasing copy and -1 for its negation', () => {
    const a = [1, 2, 3, 4, 5]
    expect(correlation(a, a)).toBeCloseTo(1, 10)
    expect(correlation(a, a.map((x) => -x))).toBeCloseTo(-1, 10)
  })

  it('returns null for a constant series rather than dividing by zero', () => {
    expect(correlation([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull()
  })

  it('returns null when there is too little data to mean anything', () => {
    expect(correlation([1, 2], [1, 2])).toBeNull()
  })
})

describe('meanPairwiseCorrelation', () => {
  it('averages over all pairs', () => {
    const a = [1, 2, 3, 4, 5]
    // a vs a = 1, a vs -a = -1, -a vs a... three pairs: 1, -1, -1 => -1/3
    expect(meanPairwiseCorrelation([a, a, a.map((x) => -x)])).toBeCloseTo((1 - 1 - 1) / 3, 6)
  })

  it('returns null with fewer than two usable series, so the caller fails closed', () => {
    expect(meanPairwiseCorrelation([[1, 2, 3]])).toBeNull()
    expect(meanPairwiseCorrelation([])).toBeNull()
  })
})

describe('deflatedSharpe — the effectiveT argument is load-bearing', () => {
  // A series with a small positive drift, deterministic so the test is stable.
  const returns = Array.from({ length: 345 }, (_, i) => 0.015 + 0.06 * Math.sin(i * 1.7))

  it('defaults to returns.length, preserving pre-existing behaviour', () => {
    expect(deflatedSharpe(returns, 100)).toBe(deflatedSharpe(returns, 100, returns.length))
    expect(probabilisticSharpe(returns, 0)).toBe(probabilisticSharpe(returns, 0, returns.length))
  })

  it('a SMALLER effective T lowers the deflated Sharpe', () => {
    // This is the whole point: clustering must move the number in the
    // conservative direction. If it did not, the correction would be cosmetic.
    const full = deflatedSharpe(returns, 1053, returns.length)!
    const clustered = deflatedSharpe(returns, 1053, 114)!
    expect(clustered).toBeLessThan(full)
  })

  it('discounts BOTH the PSR z and the expected-max bar, not just one', () => {
    // Passing effectiveT must change the result even at nTrials=1, where the
    // expected-max bar is 0 — proving the PSR half is discounted too.
    expect(deflatedSharpe(returns, 1, 114)).not.toBe(deflatedSharpe(returns, 1, returns.length))
  })

  it('is monotonically decreasing in nTrials — the property that broke the first gate', () => {
    const a = deflatedSharpe(returns, 45, 114)!
    const b = deflatedSharpe(returns, 1053, 114)!
    expect(b).toBeLessThan(a)
  })
})

// Q-167 F1: the block axis the benchmark used inline, now shared with the
// /api/backtest win-rate interval so both cluster on ONE holding period.
describe('tradingDayOrdinals / holdingPeriodBlockSizes — one holding period on the trading-day axis', () => {
  it('numbers weekdays only and carries a weekend date to the preceding trading day', () => {
    // 2026-01-02 Fri, 03 Sat, 04 Sun, 05 Mon
    const ord = tradingDayOrdinals([['2026-01-02', '2026-01-05'], ['2026-01-05', '2026-01-03', '2026-01-02', '2026-01-04']])
    expect(ord.get('2026-01-02')).toBe(0)
    expect(ord.get('2026-01-03')).toBe(0)
    expect(ord.get('2026-01-04')).toBe(0)
    expect(ord.get('2026-01-05')).toBe(1)
  })

  // Q-190: 2026-01-19 (Martin Luther King Day) is a Monday on which only the round-the-clock series has a bar.
  const stock = ['2026-01-15', '2026-01-16', '2026-01-20', '2026-01-21']
  const coin = ['2026-01-15', '2026-01-16', '2026-01-17', '2026-01-18', '2026-01-19', '2026-01-20', '2026-01-21']

  it('carries an exchange holiday to the preceding trading day when only a round-the-clock series has a bar', () => {
    const ord = tradingDayOrdinals([coin, stock])
    expect(coin.map((d) => ord.get(d))).toEqual([0, 1, 1, 1, 1, 2, 3])
  })

  it('a round-the-clock series does not change the trading days of the others', () => {
    const alone = tradingDayOrdinals([stock])
    const both = tradingDayOrdinals([coin, stock])
    for (const d of stock) expect(both.get(d), d).toBe(alone.get(d))
  })

  it('with round-the-clock series only, every weekday counts', () => {
    const ord = tradingDayOrdinals([coin])
    expect(coin.map((d) => ord.get(d))).toEqual([0, 1, 1, 1, 2, 3, 4])
  })

  it('before and after the bars of the others, a weekday of a round-the-clock series counts', () => {
    const longer = ['2026-01-13', '2026-01-14', ...coin, '2026-01-22', '2026-01-23', '2026-01-24']
    const ord = tradingDayOrdinals([longer, stock])
    expect(longer.map((d) => ord.get(d))).toEqual([0, 1, 2, 3, 3, 3, 3, 4, 5, 6, 7, 7])
  })

  it('a series without a bar decides nothing', () => {
    expect(tradingDayOrdinals([coin, []])).toEqual(tradingDayOrdinals([coin]))
    expect(tradingDayOrdinals([coin, stock, []])).toEqual(tradingDayOrdinals([coin, stock]))
  })

  it('the benchmark hands over one calendar for each instrument (Q-190)', () => {
    // Merged into one list, Bitcoin's holidays are trading days again, and every other check stays green.
    const src = readFileSync('scripts/benchmark-signals.ts', 'utf8')
    expect(src).toContain('const calendars = allData.map(({ rows }) => rows.map(')
    expect(src.match(/tradingDayOrdinals\([^)]*\)/g)).toEqual(['tradingDayOrdinals(calendars)'])
  })

  it('groups trades by floor(ordinal / blockBars), and counts unmapped dates instead of dropping them', () => {
    const days = Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10))
    const ord = tradingDayOrdinals([days]) // Mon 5 … Wed 14: weekdays 0..7
    const { sizes, unmapped } = holdingPeriodBlockSizes(
      ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-12', '2026-01-10', '1999-01-01'], ord, 3)
    // ords 0,1,2 → block 0; 01-12 → ord 5 → block 1; Sat 01-10 → carried ord 4 → block 1
    expect(sizes.slice().sort()).toEqual([2, 3])
    expect(unmapped).toBe(1)
  })
})
