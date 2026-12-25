/**
 * Parameter sets for the 3-round optimization loops.
 *
 * Loop 1 — Baseline calibration: Find the global parameter set that maximizes
 *   OOS win rate across all 56 instruments. Grid: 768 combinations.
 *
 * Loop 2 — Sector tuning: Refine per-sector parameters using sector profiles.
 *   Grid: narrower search around best Loop 1 results.
 *
 * Loop 3 — Portfolio optimization: Exit rules and position sizing.
 *   Grid: exit timing, profit-taking levels, stop multipliers.
 */

import type { ParamGrid } from './gridSearch'

/**
 * Loop 1: Wide grid search to find baseline best parameters.
 * Tests 4 × 4 × 4 × 4 × 4 = 1024 combinations per instrument.
 */
export const LOOP1_GRID: ParamGrid = {
  slopeThreshold:       [0.003, 0.005, 0.008, 0.010],
  buyWScoreThreshold:   [0.20, 0.25, 0.30, 0.35],
  sellWScoreThreshold:  [-0.25, -0.30, -0.35, -0.40],
  confidenceThreshold:  [50, 55, 60, 65],
  atrStopMultiplier:    [1.2, 1.5, 2.0, 2.5],
}

/**
 * Loop 2: Narrowed search around Loop 1 best results.
 * Focus on sector-specific refinement. 4 × 4 × 3 × 2 × 3 = 288 combinations.
 */
export const LOOP2_GRID: ParamGrid = {
  slopeThreshold:       [0.003, 0.005, 0.007, 0.010],
  buyWScoreThreshold:   [0.20, 0.25, 0.28, 0.32],
  sellWScoreThreshold:  [-0.25, -0.30, -0.35],
  confidenceThreshold:  [55, 60],
  atrStopMultiplier:    [1.5, 2.0, 2.5],
}

/**
 * Known best parameters from existing benchmark analysis.
 * Used as starting point for Loop 1 grid search.
 */
export const CURRENT_BASELINE = {
  slopeThreshold: 0.005,
  buyWScoreThreshold: 0.25,
  sellWScoreThreshold: -0.30,
  confidenceThreshold: 55,
  atrStopMultiplier: 1.5,
}

/**
 * Expected improvement targets for each optimization loop.
 */
export const OPTIMIZATION_TARGETS = {
  loop1: {
    minAggregateWinRate: 0.60,     // 60% aggregate win rate (up from 56.35%)
    maxInstrumentsBelow40pct: 3,   // max 3 instruments below 40% (down from 7)
    minProfitFactor: 1.3,
    maxOSISGap: 0.08,              // strict IS-OOS gap cap (8pp)
    minOOSTrades: 10,              // minimum OOS sample size
  },
  loop2: {
    minSectorWinRate: 0.58,        // all 11 sectors above 58%
    minSectorSharpe: 0.8,
    maxSectorOSISGap: 0.08,
  },
  loop3: {
    // Q-143: superseded — scripts/portfolio-backtest.ts now checks the excess
    // Sharpe against buy-and-hold of the same names (z ≥ 2), not a bare level.
    minPortfolioSharpe: 1.0,       // portfolio-level Sharpe ≥ 1.0 (legacy hurdle construction)
    maxPortfolioDrawdown: 0.20,    // max drawdown ≤ 20%
    minOOSWinRate: 0.62,           // OOS win rate ≥ 62%
    maxVaR99_10d: 0.08,            // VaR 99% 10-day ≤ 8%
  },
}
