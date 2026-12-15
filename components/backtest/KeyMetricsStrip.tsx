'use client'

/**
 * KeyMetricsStrip — 6-card portfolio summary row for the backtest page.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx. Pure
 * presentational; composes `BacktestMetricCard`. Computes the displayed
 * Sharpe heuristic inline so the caller only passes the portfolio object.
 */

import { BacktestMetricCard } from './BacktestMetricCard'
import { formatPercent } from '@/lib/format'
import type { PortfolioWindow, StalenessAssessment } from '@/lib/backtest/engine'

interface PortfolioSummary {
  /** Instruments inside the aggregate (Q-136: untradeable ones are not). */
  totalInstruments: number
  /** Q-167 F2: the curve-derived figures are null when the combine could not run. */
  avgReturn: number | null
  avgAnnReturn: number | null
  bnhAvg: number | null
  alpha: number | null
  maxPortfolioDd: number | null
  /** Q-167 (QV-2): null when no trade closed. */
  winRate: number | null
  totalTrades: number
  /** Q-167 F2: why the figures are null; optional for cached responses that predate it. */
  portfolioUnavailableReason?: string | null
  /** Q-167 R9: optional for cached responses that predate them. */
  portfolioWindow?: PortfolioWindow | null
  staleness?: StalenessAssessment
}

interface KeyMetricsStripProps {
  portfolio: PortfolioSummary
  instrumentCount: number
}

function fmtPct(v: number, sign = true): string {
  return formatPercent(v, 2, sign)
}

function fmtRatio(v: number | null): string {
  return v == null ? '—' : v === Infinity ? '∞' : v.toFixed(2)
}

export function KeyMetricsStrip({ portfolio, instrumentCount }: KeyMetricsStripProps) {
  // Q-136 red-team F4 (I2): with every selected instrument excluded, the
  // aggregator's zeros rendered as "Portfolio Return 0.00% · Excess 0.00%" —
  // a measurement nobody made (BTC's own buy-and-hold was +59.5%).
  if (portfolio.totalInstruments === 0) {
    return (
      <div role="status" data-testid="no-portfolio" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        No portfolio figures: none of the {instrumentCount} backtested instrument{instrumentCount === 1 ? '' : 's'} in this selection
        could be included (each either never opened a position or had too little history; see the notes below).
      </div>
    )
  }
  // Q-167 F2: members can be included and still share too few dates to
  // combine. The aggregator then returns null figures with a reason; this
  // guard used to check only the member count, so those would have rendered
  // as "+0.00%". Destructured so the checks below narrow the types.
  const { avgReturn, avgAnnReturn, bnhAvg, alpha, maxPortfolioDd } = portfolio
  if (avgReturn == null || avgAnnReturn == null || bnhAvg == null || alpha == null || maxPortfolioDd == null) {
    return (
      <div role="status" data-testid="no-portfolio" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        No portfolio figures: {portfolio.portfolioUnavailableReason ?? 'the portfolio figures could not be computed'}.
      </div>
    )
  }
  // annualised return / max drawdown — a MAR (Calmar) ratio, NOT a Sharpe.
  // It was labelled "Sharpe Ratio" in the UI while the comment here admitted it
  // was not one (Q-079, Q-103). The label now matches the arithmetic.
  //
  // The `> 0` guard on the return was removed deliberately. It made the negative
  // branch UNREACHABLE, so a LOSING portfolio rendered an em dash instead of a
  // negative ratio — the worst outcome silently displayed as "no data".
  //
  // Residual, stated rather than implied: `fmtRatio` handles null and Infinity
  // but not NaN, and the old `avgAnnReturn > 0` test incidentally swallowed a
  // NaN numerator. Nothing in the engine currently produces one
  // (`truePortfolioAnnReturn`, engine.ts:152), so this is latent, not live.
  const displayedMar =
    maxPortfolioDd > 0
      ? avgAnnReturn / (maxPortfolioDd || 1)
      : null

  // Q-167 R9 (I2): the window these figures cover was payload-only. A lagging
  // member that is not excluded (staleness not assessed with < 3 members, or
  // a stale pair setting the reference) silently ended the window early — on
  // the committed fixtures `?tickers=CAT,AAPL` ended it on 2026-10-09.
  const w = portfolio.portfolioWindow
  const st = portfolio.staleness
  const endIsBehind = w != null && st != null && w.endSessionsBehindNewest > st.maxSessionsBehind

  return (
    <div className="space-y-2">
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <BacktestMetricCard
        label="Portfolio Return"
        value={fmtPct(avgReturn)}
        sub={`Ann: ${fmtPct(avgAnnReturn)}`}
        color={avgReturn >= 0 ? 'text-emerald-400' : 'text-red-400'}
      />
      <BacktestMetricCard
        // NOT "Alpha": this is the raw arithmetic difference
        // (`truePortfolioReturn - bnhAvg`, engine.ts:213), carrying no
        // risk adjustment and no significance test. Naming it alpha asserts
        // skill the measurement does not establish — see CLAUDE.md I5.
        label="Excess vs B&H"
        value={fmtPct(alpha)}
        // F-2 (2026-07-06): B&H is measured over the SAME end-aligned common
        // window as the portfolio return — say so, since the number moved.
        sub={`B&H avg (matched window): ${fmtPct(bnhAvg)}`}
        color={alpha > 0 ? 'text-cyan-400' : 'text-orange-400'}
      />
      <BacktestMetricCard
        label="Return / Max DD"
        value={fmtRatio(displayedMar)}
        sub="Ann. return ÷ max drawdown"
        // Color the Sharpe card by the displayed Sharpe value, not alpha.
        // Pre-fix the card was painted by `portfolio.alpha > 0` which made
        // a strong Sharpe + weak alpha portfolio look grey/bad and the
        // reverse case look cyan/good — visual-label mismatch.
        color={displayedMar == null ? 'text-slate-400' : displayedMar >= 1 ? 'text-cyan-400' : displayedMar >= 0 ? 'text-amber-400' : 'text-red-400'}
      />
      <BacktestMetricCard
        label="Max Drawdown"
        // `Math.abs` is defensive — `lib/backtest/engine.ts` currently
        // stores `maxPortfolioDd` as a positive magnitude, so the hard-
        // coded `-` prefix produces the right output today. If the engine
        // ever switches to signed-drawdown convention, the cell would
        // otherwise render `--25.0%`. Math.abs makes us convention-agnostic.
        value={`-${(Math.abs(maxPortfolioDd) * 100).toFixed(1)}%`}
        sub="Portfolio peak-to-trough"
        color="text-red-400"
      />
      <BacktestMetricCard
        label="Win Rate"
        value={portfolio.winRate != null ? `${(portfolio.winRate * 100).toFixed(1)}%` : '—'}
        sub={portfolio.winRate != null ? `${portfolio.totalTrades} total trades` : 'no trades'}
        color={portfolio.winRate != null && portfolio.winRate > 0.5 ? 'text-emerald-400' : 'text-slate-400'}
      />
      <BacktestMetricCard
        label="Instruments"
        value={String(portfolio.totalInstruments)}
        sub={portfolio.totalInstruments === instrumentCount
          ? 'In the portfolio figures'
          : `In the portfolio figures, of ${instrumentCount} backtested`}
        color="text-slate-300"
      />
    </div>
    {w != null && (
      <p data-testid="portfolio-window" className="text-[11px] text-slate-400">
        Portfolio window: {w.startDate} → {w.endDate} (buy-and-hold from the first tradable close, {w.bnhStartDate}).
      </p>
    )}
    {w != null && endIsBehind && (
      <p role="status" data-testid="window-end-behind" className="text-[11px] text-amber-300">
        The window ends {w.endDate}, {w.endSessionsBehindNewest} sessions before the newest data
        ({w.newestLastBarDate}), because {w.endSetBy.join(', ')} {w.endSetBy.length === 1 ? 'has' : 'have'} no
        data after it. The figures above cover only that window.
      </p>
    )}
    {st != null && !st.assessed && (
      <p role="status" data-testid="staleness-not-assessed" className="text-[11px] text-amber-300">
        Stale-data check not run: {st.notAssessedReason ?? 'reason not given'}.
      </p>
    )}
    </div>
  )
}
