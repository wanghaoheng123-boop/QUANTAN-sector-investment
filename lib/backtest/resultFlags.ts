import type { BacktestResult } from './core'

/**
 * Q-136 — an instrument that never opened a position because every BUY signal
 * was worth less than one whole unit at the per-position allocation.
 *
 * Its flat equity curve is the sizing rule refusing to trade, not a strategy
 * result, so the portfolio aggregate excludes it and the UI labels it rather
 * than printing "0.0%" and an excess return the strategy never had a chance
 * to earn. One definition, read by the aggregator and the table.
 *
 * A leaf module (type-only import) so client components can use it.
 */
/**
 * Q-167 (red-team F4) — the results that are members of the PORTFOLIO
 * figures, for client surfaces that re-derive a portfolio quantity in the
 * browser (trade log, top-equity chart, analysis tables). The server excludes
 * members it could not place on the dated calendar (`excludedMembers`); a
 * surface that re-aggregates `results` without the same exclusion shows a
 * different portfolio from the one the cards describe. `excluded` is optional
 * so a cached response from before the field existed still renders.
 */
export function withoutExcludedMembers<T extends { ticker: string }>(
  results: readonly T[],
  excluded: readonly { ticker: string }[] | undefined,
): T[] {
  if (excluded == null || excluded.length === 0) return [...results]
  const out = new Set(excluded.map((m) => m.ticker))
  return results.filter((r) => !out.has(r.ticker))
}

export function isUntradeable(r: Pick<BacktestResult, 'totalTrades' | 'unaffordableEntries'>): boolean {
  return r.totalTrades === 0 && (r.unaffordableEntries ?? 0) > 0
}
