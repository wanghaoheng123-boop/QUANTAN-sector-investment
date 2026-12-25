/**
 * Q-074 — direct unit tests for the untested exports flagged by the
 * 2026-06-03 quant function audit (reviews/FUNCTION-AUDIT-QUANT-2026-06-03.md).
 *
 * Of the 24 flagged exports, 9 gained direct references via
 * __tests__/backtest/mutationHardening.golden.test.ts (Q-075 wave) and
 * signalHelpers.test.ts / frameworks.test.ts. This file covers these:
 * rollingVwapArray (it replaced vwapArray and vwapArrayWindow, Q-250),
 * alignCloses, logReturns, trailingReturn, listPortfolioIds,
 * appendClosedTrade, loadClosedTrades, marginalVaR, formatStressResults.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { rollingVwapArray } from '@/lib/quant/indicators'
import { alignCloses, logReturns, trailingReturn } from '@/lib/quant/relativeStrength'
import {
  listPortfolioIds,
  appendClosedTrade,
  loadClosedTrades,
  type ClosedTrade,
} from '@/lib/portfolio/tracker'
import { marginalVaR } from '@/lib/portfolio/var'
import { formatStressResults, type StressTestResult } from '@/lib/portfolio/stressTest'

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

// ─── portfolio tracker (localStorage-backed) ─────────────────────────────────

function makeLocalStorageMock() {
  const store = new Map<string, string>()
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size
    },
  }
}

const sampleTrade: ClosedTrade = {
  ticker: 'AAPL',
  sector: 'Technology',
  entryDate: '2026-01-05',
  exitDate: '2026-02-02',
  shares: 10,
  entryPrice: 100,
  exitPrice: 110,
  realizedPnl: 100,
  realizedPnlPct: 0.1,
  holdingDays: 20,
  exitReason: 'signal',
}

describe('tracker — listPortfolioIds / appendClosedTrade / loadClosedTrades', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', makeLocalStorageMock())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('appendClosedTrade → loadClosedTrades round-trips in order', () => {
    expect(loadClosedTrades('p1')).toEqual([])
    appendClosedTrade('p1', sampleTrade)
    appendClosedTrade('p1', { ...sampleTrade, ticker: 'MSFT' })
    const loaded = loadClosedTrades('p1')
    expect(loaded).toHaveLength(2)
    expect(loaded[0].ticker).toBe('AAPL')
    expect(loaded[1].ticker).toBe('MSFT')
    expect(loadClosedTrades('other')).toEqual([]) // keyed per portfolio
  })

  it('corrupted or non-array stored JSON fails closed to []', () => {
    appendClosedTrade('p2', sampleTrade)
    const key = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).find(
      (k) => k.includes('p2'),
    )!
    localStorage.setItem(key, '{not json')
    expect(loadClosedTrades('p2')).toEqual([])
    // append on corrupt storage re-initializes instead of throwing
    appendClosedTrade('p2', sampleTrade)
    expect(loadClosedTrades('p2')).toHaveLength(1)
    localStorage.setItem(key, '"a string"')
    expect(loadClosedTrades('p2')).toEqual([])
  })

  it('listPortfolioIds extracts ids from the quantan-portfolio- prefix only', () => {
    localStorage.setItem('quantan-portfolio-alpha', '{}')
    localStorage.setItem('quantan-portfolio-beta', '{}')
    localStorage.setItem('unrelated-key', '{}')
    expect(listPortfolioIds().sort()).toEqual(['alpha', 'beta'])
  })
})

describe('tracker — SSR guards (no localStorage global)', () => {
  it('returns empty/no-ops when localStorage is undefined', () => {
    // Node ≥22 ships a global localStorage; stub it away so the SSR guard
    // branch is exercised deterministically on every runtime.
    vi.stubGlobal('localStorage', undefined)
    try {
      expect(typeof localStorage).toBe('undefined')
      expect(listPortfolioIds()).toEqual([])
      expect(loadClosedTrades('p1')).toEqual([])
      expect(() => appendClosedTrade('p1', sampleTrade)).not.toThrow()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// ─── marginalVaR ─────────────────────────────────────────────────────────────

describe('marginalVaR — exact perturbation pins', () => {
  // Q-163 refixture: computeVaR now refuses 99% VaR below the F1.20 gate of
  // 250 observations, so the former 100-return fixture returns {} (pinned
  // below). 250 returns: 245 × +0.001 and 5 tail losses. At 99% confidence,
  // varIdx = floor(0.01×250) = 2 → historical VaR = −sorted[2] = 0.04.
  const portfolioReturns = [
    ...Array.from({ length: 245 }, () => 0.001),
    -0.02, -0.03, -0.04, -0.05, -0.06,
  ]

  it('same-as-portfolio position: marginal VaR = +VaR of the tail bar (0.04)', () => {
    const out = marginalVaR(portfolioReturns, { SAME: [...portfolioReturns] })
    // perturbed = 1.01×r → VaR 0.0404 → (0.0404 − 0.04)/0.01 = 0.04
    expect(out.SAME).toBeCloseTo(0.04, 10)
  })

  it('perfect hedge position: negative marginal VaR of the same magnitude', () => {
    const hedge = portfolioReturns.map((r) => -r)
    const out = marginalVaR(portfolioReturns, { HEDGE: hedge })
    // perturbed = 0.99×r → VaR 0.0396 → (0.0396 − 0.04)/0.01 = −0.04
    expect(out.HEDGE).toBeCloseTo(-0.04, 10)
  })

  it('skips length-mismatched positions; empty on insufficient history', () => {
    const out = marginalVaR(portfolioReturns, { BAD: [0.01, 0.02] })
    expect(out).toEqual({})
    expect(marginalVaR([0.01, -0.01], { X: [0.01, -0.01] })).toEqual({})
  })

  it('Q-163: 100 returns at 99% are below the 250-obs gate → {} (was 0.05)', () => {
    const hundred = [
      ...Array.from({ length: 95 }, () => 0.001),
      -0.02, -0.03, -0.04, -0.05, -0.06,
    ]
    expect(marginalVaR(hundred, { SAME: [...hundred] })).toEqual({})
    // …while 95% on the same 100 returns clears its 100-obs gate.
    expect(Object.keys(marginalVaR(hundred, { SAME: [...hundred] }, 0.95))).toEqual(['SAME'])
  })
})

// ─── formatStressResults ─────────────────────────────────────────────────────

describe('formatStressResults — exact table rendering', () => {
  const result: StressTestResult = {
    scenario: {
      id: 'covid2020',
      name: 'COVID Crash',
      startDate: '2020-02-19',
      endDate: '2020-03-23',
      description: 'Pandemic selloff',
      spyDrawdown: -0.34,
    },
    status: 'COMPUTED',
    reason: null,
    ruinDate: null,
    portfolioReturn: -0.2512,
    maxDrawdown: 0.3056,
    recoveryDays: null,
    tickerReturns: { AAPL: -0.2, TSLA: -0.4 },
    worstTicker: { ticker: 'TSLA', return: -0.4, contribution: -0.2 },
    bestTicker: { ticker: 'AAPL', return: -0.2, contribution: -0.1 },
    estimatedLoss: -25120,
    coverage: { observations: 24, weightCoverage: 1, windowCoverage: 1 },
    warnings: [],
  }

  it('renders header, divider, and a formatted row', () => {
    const txt = formatStressResults([result])
    const lines = txt.split('\n')
    expect(lines[0]).toBe(
      'Scenario                 | Port Return | Max DD  | vs SPY  | Worst Ticker',
    )
    expect(lines[1]).toBe('-'.repeat(80))
    expect(lines[2]).toBe('COVID Crash              | -25.1%      | 30.6%   | -34.0%  | TSLA (-40.0%)')
  })

  it('renders N/A when there is no worst ticker; empty input → header only', () => {
    const noWorst = formatStressResults([{ ...result, worstTicker: null }])
    expect(noWorst.split('\n')[2].endsWith('N/A')).toBe(true)
    expect(formatStressResults([]).split('\n')).toHaveLength(2)
  })

  it('Q-163: a NOT_COMPUTABLE row renders — and its status, never 0.0%', () => {
    const refused: StressTestResult = {
      ...result, status: 'NOT_COMPUTABLE', reason: 'no data',
      portfolioReturn: null, maxDrawdown: null, estimatedLoss: null,
      worstTicker: null, bestTicker: null,
    }
    expect(formatStressResults([refused]).split('\n')[2]).toBe(
      'COVID Crash              | —           | —       | -34.0%  | N/A  [NOT_COMPUTABLE]',
    )
  })
})
