import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  backtestInstrument,
  aggregatePortfolio,
  TX_COST_BPS_PER_SIDE,
  TX_COST_PCT_PER_SIDE,
  BACKTEST_WARMUP_BARS,
} from '@/lib/backtest/engine'
import type { OhlcvRow } from '@/lib/backtest/engine'
import { loadStockHistory } from '@/lib/backtest/dataLoader'

// Deterministic LCG (same constants as engine.equity.invariant.test.ts). Fixtures
// MUST NOT use Math.random(): a non-seeded fixture makes stryker-weekly mutation
// scores swing run-to-run (killed↔survived flips on identical commits) because the
// covering test's inputs change between runs. Seed from the shape parameters so
// each distinct call is reproducible without touching any call site.
function makeRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xFFFFFFFF
  }
}

// Generate synthetic OHLCV data (deterministic; seeded from the shape params,
// with an optional explicit `seed` for tests that need several distinct-but-
// reproducible draws — e.g. "retry until the series produces a trade").
function generateRows(
  count: number,
  startPrice: number,
  dailyReturn: number = 0.0005,
  volatility: number = 0.02,
  seed?: number,
): OhlcvRow[] {
  const rng = makeRng(
    seed !== undefined
      ? (seed >>> 0) || 1
      : (Math.round(count * 1000 + startPrice * 100 + dailyReturn * 1e6 + volatility * 1e5) >>> 0) || 1,
  )
  const rows: OhlcvRow[] = []
  let price = startPrice
  const startTime = Math.floor(new Date('2019-01-01').getTime() / 1000)

  for (let i = 0; i < count; i++) {
    const noise = (rng() - 0.5) * volatility * price
    const open = price
    const close = price * (1 + dailyReturn) + noise
    const high = Math.max(open, close) + Math.abs(noise) * 0.5
    const low = Math.min(open, close) - Math.abs(noise) * 0.5

    rows.push({
      time: startTime + i * 86400,
      open,
      high,
      low,
      close: Math.max(close, 1), // prevent negative prices
      volume: 1_000_000 + Math.floor(rng() * 500_000),
    })
    price = Math.max(close, 1)
  }
  return rows
}

describe('Transaction Cost Model', () => {
  it('has correct cost values', () => {
    expect(TX_COST_BPS_PER_SIDE).toBe(11)
    expect(TX_COST_PCT_PER_SIDE).toBeCloseTo(0.0011, 10)
  })
})

describe('Backtest Engine', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('returns minimal result for insufficient data (<252 bars)', () => {
    const rows = generateRows(100, 100)
    const result = backtestInstrument('TEST', 'Technology', rows)
    expect(result.totalTrades).toBe(0)
    expect(result.closedTrades).toHaveLength(0)
    expect(result.totalReturn).toBe(0)
  })

  it('returns valid result for sufficient data', () => {
    const rows = generateRows(500, 100, 0.0003, 0.015)
    const result = backtestInstrument('TEST', 'Technology', rows)

    expect(result.ticker).toBe('TEST')
    expect(result.sector).toBe('Technology')
    expect(result.days).toBe(500)
    expect(result.initialPrice).toBeCloseTo(rows[0].close, 5)
    expect(result.finalPrice).toBeCloseTo(rows[rows.length - 1].close, 5)
    expect(result.equityCurve.length).toBeGreaterThan(0)
    expect(result.equityCurve[0]).toBe(100_000) // initial capital
  })

  it('equity curve starts at initial capital', () => {
    const rows = generateRows(300, 100)
    const result = backtestInstrument('TEST', 'Technology', rows)
    expect(result.equityCurve[0]).toBe(100_000)
  })

  it('win rate is between 0 and 1', () => {
    const rows = generateRows(500, 100, 0.0003)
    const result = backtestInstrument('TEST', 'Technology', rows)
    expect(result.winRate).toBeGreaterThanOrEqual(0)
    expect(result.winRate).toBeLessThanOrEqual(1)
  })

  it('max drawdown is between 0 and 1', () => {
    const rows = generateRows(500, 100, 0.0003)
    const result = backtestInstrument('TEST', 'Technology', rows)
    expect(result.maxDrawdown).toBeGreaterThanOrEqual(0)
    expect(result.maxDrawdown).toBeLessThanOrEqual(1)
  })

  it('buy-and-hold return matches the price change over the TRADED window', () => {
    // MIGRATION NOTE — Q110-Q1 (2026-09-05). This asserted the B&H base was
    // `result.initialPrice` (= rows[0].close). That identity was the bug: the
    // strategy cannot act until BACKTEST_WARMUP_BARS have passed, so B&H must
    // start there too. `initialPrice` is the start of the DATA and is
    // deliberately NOT the benchmark base — see the field's docstring in
    // lib/backtest/core.ts. Restoring the old form re-freezes the defect.
    const rows = generateRows(500, 100, 0.001)
    const result = backtestInstrument('TEST', 'Technology', rows)
    const base = rows[BACKTEST_WARMUP_BARS].close
    const expectedBnH = (result.finalPrice - base) / base
    expect(result.bnhReturn).toBeCloseTo(expectedBnH, 5)
    // Reachability: the two bases really differ on this fixture, so the
    // assertion above is not accidentally equivalent to the old one.
    expect(result.initialPrice).not.toBeCloseTo(base, 2)
  })

  it('excess return = total return - buy-and-hold', () => {
    const rows = generateRows(500, 100, 0.0005)
    const result = backtestInstrument('TEST', 'Technology', rows)
    expect(result.excessReturn).toBeCloseTo(result.totalReturn - result.bnhReturn, 10)
  })

  it('closed trades have valid P&L percentages', () => {
    // One walk alone may not trade.
    const trades = [1, 2, 3, 4, 5, 6].flatMap((seed) => backtestInstrument('TEST', 'Technology', generateRows(600, 100, 0.0004, 0.03, seed)).closedTrades)
    expect(trades.length).toBeGreaterThan(1)
    for (const trade of trades) {
      expect(trade.pnlPct).not.toBeNull()
      expect(Number.isFinite(trade.pnlPct)).toBe(true)
      expect(trade.entryPrice).toBeGreaterThan(0)
      expect(trade.exitPrice).toBeGreaterThan(0)
      expect(trade.shares).toBeGreaterThan(0)
    }
  })

  // Random walks whose open lies beside the close of the day before, so that the two cannot be confused.
  const walks = () => [1, 2, 3, 4, 5, 6].map((seed) => generateRows(600, 100, 0.0004, 0.03, seed)
    .map((r, i) => ({ ...r, open: r.open * (1 + 0.004 * Math.cos(i)), high: r.high * 1.01, low: r.low * 0.99 })))
  it.each([
    ['production', '0', walks],
    ['research', '1', () => [loadStockHistory('XOM').slice(0, 360)]], // it does not trade on the walks; one trade, as the weekly mutation run repeats this test
  ])('no look-ahead: what comes after a day changes nothing up to that day (%s signal)', (_name, research, histories) => {
    vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', research)
    const run = (rows: OhlcvRow[]) => backtestInstrument('TEST', 'Technology', rows)
    const atEntry = ({ date, entryPrice, shares, value, regime, dipSignal, confidence, reason, atrAtrPctAtEntry }: ReturnType<typeof run>['closedTrades'][number]) =>
      ({ date, entryPrice, shares, value, regime, dipSignal, confidence, reason, atrAtrPctAtEntry })
    let trades = 0
    for (const rows of histories()) {
      const days = rows.map((r) => new Date(r.time * 1000).toISOString().slice(0, 10))
      const real = run(rows)
      // A trade still open at the end is closed at the last close, which has no next open.
      real.closedTrades.filter((t) => t.exitReason !== 'end_of_data').forEach((trade, n) => {
        trades++
        const [entry, exit] = [days.indexOf(trade.date), days.indexOf(trade.exitDate!) - 1]
        expect([trade.entryPrice, trade.exitPrice]).toEqual([rows[entry + 1].open, rows[exit + 1].open])
        for (const today of [entry, entry + 1, exit - 1, exit]) {
          for (const factor of [0.5, 0.95, 1.05, 2]) {
            // Every later bar moves by an amount of its own, and by ten days. Only the next open stays: today's order is filled there.
            const other = run(rows.map((r, i) => {
              if (i <= today) return r
              const f = factor * (1 + 0.04 * Math.sin(i))
              const [open, close] = [i === today + 1 ? r.open : r.open * f, r.close * f]
              const time = i === today + 1 ? r.time : r.time + 10 * 86_400
              return { ...r, time, open, close, high: Math.max(open, close) * 1.01, low: Math.min(open, close) * 0.99, volume: r.volume * f }
            }))
            const marks = real.equityDates.filter((d) => d <= days[today]).length
            expect(other.equityCurve.slice(0, marks)).toEqual(real.equityCurve.slice(0, marks))
            expect(atEntry(other.closedTrades[n])).toEqual(atEntry(trade))
            if (today === exit) expect(other.closedTrades[n]).toEqual(trade)
          }
        }
      })
    }
    expect(trades).toBeGreaterThan(0)
  })

  it('respects custom config', () => {
    const rows = generateRows(500, 100)
    const result = backtestInstrument('TEST', 'Technology', rows, {
      initialCapital: 50_000,
    })
    expect(result.equityCurve[0]).toBe(50_000)
  })
})

describe('Portfolio Aggregation', () => {
  it('aggregates multiple instruments', () => {
    const rows1 = generateRows(500, 100, 0.0005)
    const rows2 = generateRows(500, 50, 0.0003)

    const r1 = backtestInstrument('AAPL', 'Technology', rows1)
    const r2 = backtestInstrument('XOM', 'Energy', rows2)

    const portfolio = aggregatePortfolio([r1, r2])

    expect(portfolio.totalInstruments).toBe(2)
    expect(portfolio.totalTrades).toBe(r1.totalTrades + r2.totalTrades)
    // Q-167 (QV-2): null, not 0, when neither instrument closed a trade.
    if (portfolio.totalTrades === 0) {
      expect(portfolio.winRate).toBeNull()
    } else {
      expect(portfolio.winRate).toBeGreaterThanOrEqual(0)
      expect(portfolio.winRate).toBeLessThanOrEqual(1)
    }
  })

  it('sector returns are grouped correctly', () => {
    const rows1 = generateRows(500, 100, 0.0005)
    const rows2 = generateRows(500, 80, 0.0003)

    const r1 = backtestInstrument('AAPL', 'Technology', rows1)
    const r2 = backtestInstrument('MSFT', 'Technology', rows2)

    const portfolio = aggregatePortfolio([r1, r2])

    expect(portfolio.sectorReturns['Technology']).toBeDefined()
    expect(portfolio.sectorReturns['Technology'].tickers).toContain('AAPL')
    expect(portfolio.sectorReturns['Technology'].tickers).toContain('MSFT')
  })

  it('handles empty results array', () => {
    const portfolio = aggregatePortfolio([])
    expect(portfolio.totalInstruments).toBe(0)
    expect(portfolio.totalTrades).toBe(0)
    // Q-167 MIGRATION (QV-2): was toBe(0) — no trades is not a 0% win rate.
    expect(portfolio.winRate).toBeNull()
    expect(portfolio.excludedTickers).toEqual([])
  })

  // F-1 / F-1a (P1 regression): a single short-history instrument must NOT zero
  // the whole portfolio summary. The route includes any ticker with >=100 bars,
  // but core.ts returns a length-1 STUB equityCurve for <252 bars. Previously the
  // stub dragged minLen to 1, failed the minLen>30 combine gate, and collapsed the
  // entire summary (finalCapital $0, returns 0, Sharpe null, alpha -bnhAvg).
  it('excludes a <252-bar instrument from the summary instead of zeroing it', () => {
    // Reuse the same BacktestResult objects across both the mixed and full-only
    // portfolios so the comparison isolates the short-instrument exclusion.
    const full1 = backtestInstrument('AAPL', 'Technology', generateRows(500, 100, 0.0008, 0.02))
    const full2 = backtestInstrument('MSFT', 'Technology', generateRows(500, 80, 0.0006, 0.02))
    const short = backtestInstrument('NEWCO', 'Technology', generateRows(150, 50, 0.0005, 0.02))

    // Precondition: the short instrument is a length-1 stub (the bug's trigger).
    expect(short.days).toBe(150)
    expect(short.equityCurve).toHaveLength(1)

    const fullOnly = aggregatePortfolio([full1, full2])
    const mixed = aggregatePortfolio([full1, full2, short])

    // Regression guard: the summary did NOT degenerate. Before the fix these were 0.
    expect(mixed.finalCapital).toBeGreaterThan(0)
    expect(mixed.initialCapital).toBeGreaterThan(0)

    // The stub must not perturb ANY equity-curve-derived figure — it is simply
    // dropped, so the mixed portfolio matches the full-only portfolio exactly.
    // Q-167 F2: figures are nullable now; both portfolios computed them.
    expect(fullOnly.portfolioUnavailableReason).toBeNull()
    expect(mixed.finalCapital).toBeCloseTo(fullOnly.finalCapital!, 6)
    expect(mixed.initialCapital).toBeCloseTo(fullOnly.initialCapital!, 6)
    expect(mixed.totalReturn).toBeCloseTo(fullOnly.totalReturn!, 10)
    expect(mixed.annualizedReturn).toBeCloseTo(fullOnly.annualizedReturn!, 10)
    expect(mixed.maxDrawdown).toBeCloseTo(fullOnly.maxDrawdown!, 10)
    expect(mixed.bnhAvg).toBeCloseTo(fullOnly.bnhAvg!, 10)
    expect(mixed.alpha).toBeCloseTo(fullOnly.alpha!, 10)
    expect(mixed.sharpeRatio).toStrictEqual(fullOnly.sharpeRatio)
    expect(mixed.sortinoRatio).toStrictEqual(fullOnly.sortinoRatio)

    // …and it is disclosed, not silently swallowed.
    expect(mixed.excludedTickers).toContain('NEWCO')
    expect(mixed.excludedTickers).not.toContain('AAPL')
    expect(mixed.excludedTickers).not.toContain('MSFT')
    expect(fullOnly.excludedTickers).toEqual([])

    // Only the two full-history constituents count toward the portfolio.
    expect(mixed.totalInstruments).toBe(2)
    expect(mixed.sectorReturns['Technology'].tickers).not.toContain('NEWCO')
  })

  // Degenerate-but-honest case: when EVERY instrument is too short, the summary is
  // zero (genuinely uncomputable) AND every ticker is disclosed as excluded — not
  // a misleading mix of a real-looking $0 with hidden causes.
  it('discloses all tickers when the whole universe is short-history', () => {
    const a = backtestInstrument('AAA', 'Technology', generateRows(120, 100))
    const b = backtestInstrument('BBB', 'Energy', generateRows(200, 50))

    const portfolio = aggregatePortfolio([a, b])

    expect(portfolio.excludedTickers.sort()).toEqual(['AAA', 'BBB'])
    expect(portfolio.totalInstruments).toBe(0)
    // Q-167 F2 MIGRATION: was toBe(0) — uncomputable is MISSING, not zero.
    expect(portfolio.finalCapital).toBeNull()
    expect(portfolio.totalReturn).toBeNull()
    expect(portfolio.sharpeRatio).toBeNull()
  })
})

// ─── F-9 + F-2 (2026-07-06): friction SSOT + window-matched alpha ────────────
describe('F-9 / F-2 regression (2026-07-06)', () => {
  it('F-9: BUY entries fill at the raw next-open (no 2 bps price markup)', () => {
    // Friction must live solely in TX_COST_PCT_PER_SIDE (11 bps/side SSOT).
    // Before the fix entryPrice = open × 1.0002, which is never an exact row open.
    let rows: OhlcvRow[] = []
    let result: ReturnType<typeof backtestInstrument> | null = null
    for (let attempt = 0; attempt < 40 && (result?.closedTrades.length ?? 0) === 0; attempt++) {
      // Distinct-but-reproducible draws per attempt (seed = attempt + 1).
      rows = generateRows(600, 100, 0.0004, 0.03, attempt + 1)
      result = backtestInstrument('TEST', 'Technology', rows)
    }
    expect(result!.closedTrades.length, 'synthetic series produced no trades in 40 attempts').toBeGreaterThan(0)
    const openSet = new Set(rows.map(r => r.open))
    for (const t of result!.closedTrades) {
      if (t.action === 'BUY') {
        expect(openSet.has(t.entryPrice), `entryPrice ${t.entryPrice} must be an exact row open`).toBe(true)
      }
    }
  })

  it('bnhCurve is index-aligned with equityCurve (same length, same cadence)', () => {
    for (const [count, drift] of [[500, 0.0005], [420, -0.0002], [600, 0.001]] as const) {
      const result = backtestInstrument('TEST', 'Technology', generateRows(count, 100, drift, 0.02))
      expect(result.bnhCurve).toBeDefined()
      expect(result.bnhCurve).toHaveLength(result.equityCurve.length)
    }
  })

  // Q-167 MIGRATION: this fixture gave both instruments the SAME start date
  // and different lengths, so they ENDED 180 days apart — and the old test
  // end-aligned them anyway, pinning exactly the QV-5 defect (a member whose
  // data stops early, shifted into the other's final dates). The histories are
  // now unequal but end on the same day, and the oracle looks the window up
  // by DATE.
  it('F-2: portfolio bnhAvg is measured over the SAME dated common window', () => {
    // Unequal histories: the combine window is the SHORTER curve; B&H must be
    // measured over that window too, not each instrument's full history.
    const r1 = backtestInstrument('AAPL', 'Technology', generateRows(600, 100, 0.0008, 0.02))
    const shift = 180 * 86_400
    const r2 = backtestInstrument('MSFT', 'Technology',
      generateRows(420, 80, 0.0004, 0.02).map((row) => ({ ...row, time: row.time + shift })))
    expect(r2.lastBarDate).toBe(r1.lastBarDate)
    const portfolio = aggregatePortfolio([r1, r2])
    expect(portfolio.excludedMembers).toEqual([])

    // Q-167 R7 MIGRATION: this oracle read B&H from common[0] — r2's SEED date,
    // a session neither strategy can trade (core.ts Q110-Q1: B&H starts at the
    // first signal bar). It now starts at the first common date that is no
    // member's seed: r2's first signal-bar close.
    const common = r2.equityDates.filter((d) => r1.equityDates.includes(d))
    const seeds = new Set([r1.equityDates[0], r2.equityDates[0]])
    const startDate = common.find((d) => !seeds.has(d))!
    expect(startDate).toBe(r2.equityDates[1])
    expect(portfolio.portfolioWindow?.bnhStartDate).toBe(startDate)
    const windowReturn = (r: typeof r1) => {
      const b = r.bnhCurve as number[]
      const start = b[r.equityDates.indexOf(startDate)]
      return (b[r.equityDates.indexOf(common[common.length - 1])] - start) / start
    }
    // r2 spans the whole window, so its share is exactly its own bnhReturn.
    expect(windowReturn(r2)).toBeCloseTo(r2.bnhReturn, 12)
    const expected = (windowReturn(r1) + windowReturn(r2)) / 2
    expect(portfolio.bnhAvg).toBeCloseTo(expected, 10)
    expect(portfolio.alpha).toBeCloseTo(portfolio.totalReturn! - expected, 10)
  })
})

// ─── F-4 (2026-07-06): Win Rate is NET of round-trip costs ───────────────────
describe('F-4: net-of-cost win classification', () => {
  const trade = (pnlPct: number) => ({
    date: '2025-01-02', ticker: 'FAKE', sector: 'Technology', action: 'BUY' as const,
    entryPrice: 100, exitPrice: 100 * (1 + pnlPct), shares: 10, value: 1000,
    regime: 'FIRST_DIP', dipSignal: 'STRONG_DIP', confidence: 80, pnlPct, reason: 'test', exitReason: 'time_exit' as const, exitDate: '2026-03-05', netPnl: null,
  })
  const fakeResult = (trades: ReturnType<typeof trade>[]) => ({
    ticker: 'FAKE', sector: 'Technology', initialPrice: 100, finalPrice: 100,
    totalReturn: 0, annualizedReturn: 0, sharpeRatio: null, sortinoRatio: null,
    // Q-143: the comparator fields every result carries.
    comparatorSharpe: null, comparatorSortino: null, sharpeDiff: null, sharpeDiffSE: null, sharpeDiffZ: null, avgGrossExposure: null, sharpeBasis: null, periodSplit: [],
    maxDrawdown: 0, winRate: 0, profitFactor: 0, avgTradeReturn: 0,
    totalTrades: trades.length, closedTrades: trades, openTrade: null,
    dailyReturns: [], equityCurve: new Array(40).fill(100_000),
    // Q-167: the combine is by date; an undated result is excluded.
    equityDates: Array.from({ length: 40 }, (_, k) => new Date(Date.UTC(2025, 0, 1 + k)).toISOString().slice(0, 10)),
    positionValueCurve: new Array(40).fill(0), lastBarDate: '2025-02-09',
    days: 300, confidenceAvg: 80, bnhReturn: 0, excessReturn: 0, unaffordableEntries: 0,
  })

  it('a positive price move inside the 22 bps round-trip cost is NOT a win', () => {
    const roundTrip = 2 * TX_COST_PCT_PER_SIDE // 22 bps
    const portfolio = aggregatePortfolio([fakeResult([
      trade(roundTrip * 0.5),  // +11 bps price move — loses money net → loss
      trade(0.05),             // +5% — clears costs → win
      trade(-0.01),            // -1% — loss
    ])])
    expect(portfolio.winRate).toBeCloseTo(1 / 3, 10)
  })

  it('a move just above the round-trip cost IS a win', () => {
    const roundTrip = 2 * TX_COST_PCT_PER_SIDE
    const portfolio = aggregatePortfolio([fakeResult([trade(roundTrip * 1.01)])])
    expect(portfolio.winRate).toBe(1)
  })
})
