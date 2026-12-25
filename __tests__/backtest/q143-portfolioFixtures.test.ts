/**
 * Q-143 — the excess Sharpe of the portfolio engine on every committed fixture. In a file of its own
 * because the mutation run leaves it out (vitest.stryker.config.ts): instrumented it takes over 60 s.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runPortfolioBacktest } from '@/lib/backtest/portfolioBacktest'
import { loadStockHistory, availableTickers } from '@/lib/backtest/dataLoader'
import { SECTORS } from '@/lib/sectors'
import { expectPaired, type Paired } from './expectPaired'

beforeAll(() => vi.stubEnv('QUANTAN_USE_ENHANCED_SIGNAL', '0'))
afterAll(() => vi.unstubAllEnvs())

describe('STRUCTURAL — the portfolio engine (portfolioBacktest.ts) on the committed fixtures', () => {
  it('a non-null Sharpe carries the comparator pair, and is the excess construction on its own curves', () => {
    const data: Record<string, ReturnType<typeof loadStockHistory>> = {}
    const sectorMap: Record<string, string> = {}
    const have = new Set(availableTickers().map((t) => t.toUpperCase()))
    for (const s of SECTORS) for (const t of s.topHoldings) {
      if (!have.has(t.toUpperCase())) continue
      const rows = loadStockHistory(t)
      if (rows.length >= 252) { data[t] = rows; sectorMap[t] = s.name }
    }
    const res = runPortfolioBacktest(data, sectorMap)
    expect(res.totalTrades).toBeGreaterThan(30)
    expect(res.sharpeRatio).not.toBeNull()
    expectPaired(res as unknown as Paired, 'PortfolioBacktestResult')
    const E = res.equityCurve
    const P = (res as unknown as { positionValueCurve?: number[] }).positionValueCurve
    expect(P).toHaveLength(E.length)
  }, 60_000)
})
