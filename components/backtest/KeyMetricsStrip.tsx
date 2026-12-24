'use client'

/**
 * KeyMetricsStrip — 7-card portfolio summary row for the backtest page.
 *
 * Q-054-NEW (Phase 16 S2): extracted from app/backtest/page.tsx. Pure
 * presentational; composes `BacktestMetricCard`. Computes the displayed
 * Sharpe heuristic inline so the caller only passes the portfolio object.
 */

import { BacktestMetricCard } from './BacktestMetricCard'
import { formatSignedPercent, formatPercent } from '@/lib/format'
import { wilsonInterval } from '@/lib/quant/winRateInterval'
import { CLAIM_Z } from '@/lib/quant/excessSharpe'
import type {
  PortfolioExposure,
  PortfolioWindow,
  PortfolioWinRateInterval,
  StalenessAssessment,
} from '@/lib/backtest/engine'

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
  /**
   * Q-167 (QV-2/EX-1/EX-2), rendered since Q-168. Optional for cached
   * responses that predate them (undefined), null when not computed.
   */
  baseRateWinRate?: number | null
  winRateInterval?: PortfolioWinRateInterval | null
  exposure?: PortfolioExposure | null
}

interface KeyMetricsStripProps {
  portfolio: PortfolioSummary
  instrumentCount: number
  /**
   * Q-168 red-team R8 (I2): true only when a ticker filter was given and NONE of
   * its tokens is in the universe. Zero instruments can also mean no filter and
   * no loadable data, or universe members with too little history; those must
   * not be blamed on a selection.
   */
  selectionMatchedNothing?: boolean
}

function fmtPct(v: number, sign = true): string {
  return sign ? formatSignedPercent(v) : formatPercent(v)
}

function fmtRatio(v: number | null): string {
  return v == null ? '—' : v === Infinity ? '∞' : v.toFixed(2)
}

const pct1 = (v: number) => (v * 100).toFixed(1)

/**
 * Q-168 (QV-2, EX-1; ledger Q164-R10, Q167-R10): what the win rate is read
 * against. The card was emerald above 50%, but the same-mechanics base rate
 * on these names — an always-long entry on every bar, held the same number of
 * bars, net of the same costs (lib/backtest/engineBaseRate.ts) — measured
 * ~58.5%, so a no-selection number rendered green. The value is now one
 * neutral colour whatever it is; the tile states the base rate and an
 * interval on the EFFECTIVE sample (Wilson on n_eff, discounting trades whose
 * holds overlap; never the too-narrow iid figure), at z = CLAIM_Z (3), and
 * only a neutral marker says when that interval excludes the base rate.
 * `baseRateSample.n` is deliberately not shown: it counts overlapping holds,
 * not independent observations.
 */
function WinRateDetail({ portfolio }: { portfolio: PortfolioSummary }) {
  const iv = portfolio.winRateInterval
  const base = portfolio.baseRateWinRate
  const n = iv?.n ?? portfolio.totalTrades
  // Q-168 red-team R4: one interval and one bar. The payload's lo/hi are the
  // 95% Wilson bounds; a "differs" marker at 95% is a weaker bar than the
  // CLAIM_Z = 3 this page applies to Sharpe differences (AnalysisTab) and that
  // design invariant I5 applies to any claim of skill (|t| > 3, Harvey, Liu &
  // Zhu 2016). So the tile recomputes the Wilson interval on the same n_eff at
  // z = CLAIM_Z, shows that interval, and marks only when IT excludes the base
  // rate. Computed here rather than in the engine, so the payload calculation
  // (and cached responses) are unchanged. The payload's lo/hi still gate it: a
  // null there means the correlation was unknown and n_eff is not trusted.
  const claim =
    iv != null && iv.lo != null && iv.hi != null && iv.nEff != null && iv.nEff > 0 && iv.n > 0 && iv.wins >= 0 && iv.wins <= iv.n
      ? wilsonInterval(iv.wins, iv.n, iv.nEff, CLAIM_Z)
      : null
  const excludes = claim != null && base != null && (base < claim.lo || base > claim.hi)
  return (
    <span className="block space-y-0.5">
      <span className="block">n = {n} trades · n_eff {iv?.nEff != null ? iv.nEff.toFixed(0) : '—'}</span>
      <span className="block">
        {iv === undefined
          ? 'interval not in this response'
          : claim != null
            ? `${CLAIM_Z}-SE interval ${pct1(claim.lo)}–${pct1(claim.hi)}% (Wilson, on n_eff)`
            : 'interval not computed: the correlation between overlapping trades is unknown'}
      </span>
      <span className="block">
        {base != null
          ? `base rate ${pct1(base)}% (entry on every day, same hold)`
          : base === undefined
            ? 'base rate — (not in this response)'
            : 'base rate — (not computed)'}
      </span>
      {excludes && (
        <span data-testid="win-rate-differs" className="inline-block rounded border border-slate-500 px-1 text-slate-200">
          differs from base rate at {CLAIM_Z} SE
        </span>
      )}
    </span>
  )
}

export function KeyMetricsStrip({ portfolio, instrumentCount, selectionMatchedNothing = false }: KeyMetricsStripProps) {
  // Q-136 red-team F4 (I2): with every selected instrument excluded, the
  // aggregator's zeros rendered as "Portfolio Return 0.00% · Excess 0.00%" —
  // a measurement nobody made (BTC's own buy-and-hold was +59.5%).
  if (instrumentCount === 0) {
    // Q-168: the filter matched nothing (the page names the unmatched tokens).
    // The message below would explain zero instruments as instruments that
    // failed to trade, which is not what happened.
    return (
      <div role="status" data-testid="no-portfolio" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        {selectionMatchedNothing
          ? 'No portfolio figures: the selection matched no backtested instrument.'
          : 'No portfolio figures: no instrument had enough price history to backtest.'}
      </div>
    )
  }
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

  const ex = portfolio.exposure

  // Q-168 (UX-7): order leads with the comparison and the invested share —
  // the two figures the others cannot be read without (EX-2: ~3% of capital
  // invested on average, so return, drawdown and MAR mostly measure idle cash).
  return (
    <div className="space-y-2">
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      <BacktestMetricCard
        // NOT "Alpha": this is the raw arithmetic difference
        // (`truePortfolioReturn - bnhAvg`, engine.ts:213), carrying no
        // risk adjustment and no significance test. Naming it alpha asserts
        // skill the measurement does not establish — see CLAUDE.md I5.
        label="Excess vs B&H"
        metricKey="excessVsBuyHold"
        value={fmtPct(alpha)}
        // F-2 (2026-07-06): B&H is measured over the SAME end-aligned common
        // window as the portfolio return — say so, since the number moved.
        sub={`B&H avg (matched window): ${fmtPct(bnhAvg)}`}
        color={alpha > 0 ? 'text-cyan-400' : 'text-orange-400'}
      />
      <BacktestMetricCard
        // Q-168 (EX-2): the exposure profile was in the payload and on no
        // surface; without it a fully-invested buy-and-hold reads as a
        // like-for-like comparison.
        label="Average invested"
        metricKey="exposure"
        value={ex ? formatPercent(ex.avgGross, 1) : '—'}
        sub={ex
          ? `of capital, on average (max ${formatPercent(ex.maxGross, 1)})`
          : ex === undefined ? 'not in this response' : 'not computed for this window'}
        color="text-white"
      />
      <BacktestMetricCard
        // Q-168 (EX-2): was "Portfolio Return". Idle cash is credited
        // nothing, so this is a return on ALL the capital, mostly uninvested.
        label="Return on capital (idle cash earns 0%)"
        metricKey="returnOnCapital"
        value={fmtPct(avgReturn)}
        sub={`Ann: ${fmtPct(avgAnnReturn)}`}
        // Q-168 red-team R3: neutral. A return on capital is not good or bad
        // on its own sign; the buy-and-hold figure it trails sits on this strip.
        color="text-white"
      />
      <BacktestMetricCard
        label="Return / Max DD"
        metricKey="returnOverMaxDd"
        value={fmtRatio(displayedMar)}
        sub="Ann. return ÷ max drawdown; no basket figure to compare"
        // Q-168 (UX-7, EX-2): was cyan at >= 1 — a grade against a bare
        // threshold, on a return and drawdown of mostly idle capital, while
        // the equal-weight basket's own MAR (1.22, array-aligned, measured
        // in diag-execution-realism EX-2, 2026-11-19) was on no surface. The
        // payload carries no basket drawdown to put beside it, so the colour
        // is removed rather than kept without its comparator.
        color="text-white"
      />
      <BacktestMetricCard
        label="Max Drawdown"
        metricKey="maxDrawdown"
        // `Math.abs` is defensive — `lib/backtest/engine.ts` currently
        // stores `maxPortfolioDd` as a positive magnitude, so the hard-
        // coded `-` prefix produces the right output today. If the engine
        // ever switches to signed-drawdown convention, the cell would
        // otherwise render `--25.0%`. Math.abs makes us convention-agnostic.
        value={`-${(Math.abs(maxPortfolioDd) * 100).toFixed(1)}%`}
        sub="Peak-to-trough of all capital, idle cash included"
        color="text-red-400"
      />
      <BacktestMetricCard
        label="Win Rate"
        metricKey="winRate"
        value={portfolio.winRate != null ? `${pct1(portfolio.winRate)}%` : '—'}
        sub={portfolio.winRate != null ? <WinRateDetail portfolio={portfolio} /> : 'no trades'}
        color="text-white"
      />
      <BacktestMetricCard
        label="Instruments"
        metricKey="instrumentsIncluded"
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
