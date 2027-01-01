/**
 * Backtest engine — pure computation, no API calls, no side effects.
 * Used by Next.js API routes and the CLI runner.
 */

import type { OhlcBar } from '@/lib/quant/indicators'
import { resolveBacktestSignal, DEFAULT_CONFIG, type BacktestConfig } from './signals'
import { precomputeSignalSeries } from './signalSeries'
import { atrArray as atr } from '@/lib/quant/indicators'
import { backtestRiskFreeRate } from '@/lib/quant/riskFreeRate'
import { excessReturns } from '@/lib/quant/excessSharpe'
import { exposureProfile } from './exposure'
import { splitIntoPeriods, type PeriodStats } from './periodSplit'
import { NO_SHARPE, pairedSharpeFields, type SharpeBasis } from './sharpeReport'
import { DEFAULT_TIME_EXIT_CONFIG, type ExitReason } from './exitRules'
import { tradingDaysPerYear } from './calendar'
import { BACKTEST_WARMUP_BARS } from './strategyConstants'
import { costBpsPerSide, DEFAULT_EXECUTION_COSTS } from './executionModel'
import { assertNotSynthetic } from '@/lib/synthetic'

// ─── Transaction cost model (SSOT: lib/backtest/executionModel.ts) ───────────
/** Basis points per side (entry OR exit); matches benchmark label net costs. */
export const TX_COST_BPS_PER_SIDE = costBpsPerSide(DEFAULT_EXECUTION_COSTS)
export const TX_COST_PCT_PER_SIDE = TX_COST_BPS_PER_SIDE / 10000

export interface OhlcvRow extends OhlcBar {
  time: number
  volume: number
  /**
   * Optional cash dividend per share on its ex-date bar (Q-021). The fixtures
   * store yahoo-finance2's `close` — split-adjusted, NOT dividend-adjusted —
   * and attach each cash dividend here separately, so the close series carries
   * no dividend effect and the engine credits dividends from this field
   * (Q-125 strategy cash, Q-126 B&H reinvestment). Q-167 corrected this
   * comment, which said the close "embeds most dividend effect"; the
   * behaviour was already right.
   */
  dividend?: number
}

// Lives in ./strategyConstants (a leaf module) so the copy that describes the
// warm-up can import it without bundling the engine (Q-139).
export { BACKTEST_WARMUP_BARS }

/**
 * Shares after reinvesting a per-share cash dividend at that bar's close.
 *
 * Q-126 (2026-09-21). Every one of the four reinvestment sites did
 * `shares += dividend / close`, which buys the dividend on exactly ONE share
 * however many are held — so only the first distribution ever compounded.
 * Three bars at 100 with a dividend of 10 on each of the last two returned
 * 20% where reinvesting both yields 21% (1.1 * 1.1 - 1).
 *
 * The prices this is applied to are split-adjusted but NOT dividend-adjusted:
 * `scripts/fetchBacktestData.mjs` takes yahoo-finance2's `close` (not
 * `adjclose`) and attaches each cash dividend to its ex-date bar separately.
 * So reinvesting the cash is correct here and does not double-count a
 * total-return-adjusted series — a precondition the audit asked to be
 * rechecked before any historical claim, and this is that recheck.
 *
 * One function, four call sites, for the same reason as Q-123/Q-124: four
 * copies of a convention drift, and these four already had.
 */
function reinvestDividend(shares: number, dividend: number, close: number): number {
  if (!(dividend > 0) || !(close > 0)) return shares
  return shares * (1 + dividend / close)
}

/** Total-return buy-and-hold including optional per-bar dividends (F1.5). */
export function computeBuyAndHoldReturn(rows: OhlcvRow[]): number {
  if (rows.length < 2) return 0
  const initial = rows[0].close
  if (initial <= 0) return 0
  let shares = 1
  for (let i = 1; i < rows.length; i++) {
    shares = reinvestDividend(shares, rows[i].dividend ?? 0, rows[i].close)
  }
  const finalValue = shares * rows[rows.length - 1].close
  return (finalValue - initial) / initial
}

/**
 * Q-133 — why `backtestInstrument` closed a position. A subset of the shared
 * `ExitReason` vocabulary (exitRules.ts): this engine has exactly these three
 * exits since the 2026-07-11 stop retirement, so the type admits no other.
 */
export type EngineExitReason = Extract<ExitReason, 'time_exit' | 'max_drawdown' | 'end_of_data'>

export interface Trade {
  date: string
  ticker: string
  sector: string
  action: 'BUY' | 'SELL'
  entryPrice: number
  exitPrice: number
  shares: number
  value: number
  regime: string
  dipSignal: string
  confidence: number
  pnlPct: number | null
  /** The ENTRY signal's reason — why the position was opened. */
  reason: string
  /**
   * Q-133: why the position closed; null while it is open. Before this field
   * the trade log could only show the entry reason, under a header that
   * promised the exit's.
   */
  exitReason: EngineExitReason | null
  /** Q-133: date of the exit FILL bar (YYYY-MM-DD); null while open. */
  exitDate: string | null
  /**
   * Net cash P&L of the round trip after both sides' costs (netCashPnl);
   * null while open. Recorded so the trade log classifies wins exactly as the
   * engine's win rate does, instead of on the raw price move.
   */
  netPnl: number | null
  atrAtrPctAtEntry?: number
  highestPriceAfterEntry?: number
}

/**
 * Exact net cash P&L of a completed round trip, after per-side costs charged on
 * the ACTUAL notional of each side.
 *
 * Q-123/Q-124 (2026-09-21). Two defects shared one root: win/loss and profit
 * factor were computed from PRICE RETURNS with a constant cost approximation,
 * in two places that did it differently.
 *
 *   Q-123 — a trade was a win when `r > 2c`. Charging the exit fee on exit
 *   notional makes the exact cash profit per entry notional `r - c*(2 + r)`,
 *   so break-even is `2c/(1-c)`, not `2c`. At c = 11 bps those differ by 2.4
 *   bps, and every return inside that sliver was booked as a win while losing
 *   money: 500 shares bought at 100 and sold at 100.2201 lost $0.071055 and
 *   reported winRate = 1.
 *
 *   Q-124 — `core` put a gross-positive but sub-threshold trade into
 *   grossLoss; `engine` put it into NEITHER sum. The same two trades therefore
 *   produced profitFactor 100 in core and Infinity after aggregating that one
 *   result. Both also summed percentages across trades of different size, so a
 *   $100 position and a $100,000 position counted equally.
 *
 * Exporting one function and calling it from both places makes the divergence
 * impossible to reintroduce by editing one site, which is why the fix is a
 * shared definition rather than two matching edits.
 */
export function netCashPnl(
  t: Pick<Trade, 'action' | 'shares' | 'entryPrice' | 'exitPrice'>,
): number {
  const c = TX_COST_PCT_PER_SIDE
  return t.action === 'BUY'
    ? t.shares * (t.exitPrice * (1 - c) - t.entryPrice * (1 + c))
    : t.shares * (t.entryPrice * (1 - c) - t.exitPrice * (1 + c))
}

export interface BacktestResult {
  ticker: string
  sector: string
  /**
   * Close of the FIRST loaded bar — the start of the DATA, not of the traded
   * window. It is deliberately NOT the buy-and-hold base: B&H is measured from
   * `rows[BACKTEST_WARMUP_BARS]` so it spans the same window the strategy
   * trades. `(finalPrice - initialPrice) / initialPrice` is therefore NOT
   * `bnhReturn`, and asserting that identity is the Q110-Q1 bug (a test did).
   */
  initialPrice: number
  finalPrice: number
  totalReturn: number
  annualizedReturn: number
  /**
   * MIGRATION (Q-143, 2026-12-05): excess Sharpe on INVESTED capital,
   * D_t = r_t − w_{t−1}·rf (Sharpe 1994; lib/quant/excessSharpe.ts), headline
   * min(iid, Lo 2002), measured from the first signal-bar mark (the window of
   * `bnhReturn`). It was (mean(r) − rf)/sd(r) on a ledger whose idle cash
   * earns 0, which charged rf on capital that was never invested (median
   * −2.0 across the committed fixtures). Non-null ONLY together with
   * `comparatorSharpe`, `sharpeDiff`, `sharpeDiffSE`, `sharpeDiffZ` and
   * `avgGrossExposure` — never shown alone (owner decision 2026-11-19, I5).
   */
  sharpeRatio: number | null
  /** MIGRATION (Q-143): Sortino on the same D, target 0; paired with `comparatorSortino`. */
  sortinoRatio: number | null
  /** Q-143: this instrument's buy-and-hold (dividends reinvested, w = 1) on the same construction and intervals. */
  comparatorSharpe: number | null
  comparatorSortino: number | null
  /** Q-143: iid strategy − iid buy-and-hold Sharpe, annualised (Jobson & Korkie 1981 / Memmel 2003). */
  sharpeDiff: number | null
  sharpeDiffSE: number | null
  sharpeDiffZ: number | null
  /** Q-143: mean over marks of position value / equity — the capital actually at risk. */
  avgGrossExposure: number | null
  /** Q-143: how the Sharpe pair was computed (iid and Lo values, rf and its source). */
  sharpeBasis: SharpeBasis | null
  /**
   * Q-143: the window split into four consecutive periods, each with its own
   * paired Sharpe. Computed here because the position-value and B&H curves it
   * needs do not cross the wire (Q-121). Empty on < 252-bar stubs.
   */
  periodSplit: PeriodStats[]
  maxDrawdown: number
  /**
   * Share of closed trades that are net-cash winners. MIGRATION (Q-167, QV-2):
   * null when there are no closed trades — it was 0, a measured-looking 0%
   * for an instrument that never traded. A real 0 now means "traded and lost
   * every time".
   */
  winRate: number | null
  profitFactor: number
  avgTradeReturn: number
  totalTrades: number
  closedTrades: Trade[]
  openTrade: Trade | null
  dailyReturns: number[]
  equityCurve: number[]
  /**
   * Q-167 (QV-5/EX-4): UTC calendar date (YYYY-MM-DD) of each equityCurve
   * mark, index-aligned with equityCurve, bnhCurve and positionValueCurve.
   * The seed mark is dated at the last warm-up bar (rows[W-1]); the mark
   * pushed while processing signal bar i is dated rows[i] — including the
   * entry/exit marks, which are valued at bar i+1's open fill; and the LAST
   * mark is dated at the final bar for every curve — the end-of-data close
   * when a position is still open, otherwise the cash, which is an
   * observation at that bar, not a forward fill (Q-167 F3; the flat curve
   * used to stop one bar early, so the portfolio window ended a session
   * before the data). Every non-stub curve therefore has
   * rows.length − W + 1 marks. The portfolio combine aligns on these dates
   * instead of array position. Empty on < 252-bar stubs.
   */
  equityDates: string[]
  /** The first of `equityDates`, which the API answer leaves out (Q-294). Only there. */
  equityFrom?: string | null
  /**
   * Q-167 (EX-2): market value of the open position at each mark (0 when
   * flat), index-aligned with equityCurve; equity = cash + this. Feeds the
   * exposure profile. Empty on < 252-bar stubs.
   */
  positionValueCurve: number[]
  /**
   * Q-167: date of the LAST LOADED BAR (YYYY-MM-DD), null with no rows. Not
   * the last equity mark — a flat-at-end curve stops one bar earlier — so
   * staleness is judged on the data, not on whether a position was open.
   */
  lastBarDate: string | null
  /**
   * Buy-and-hold value curve (dividends reinvested, scale-free) pushed at the
   * SAME cadence as equityCurve — bnhCurve[k] and equityCurve[k] mark the same
   * bar, and bnhCurve[k] is priced at the close of equityDates[k] (Q-167 F7:
   * the seed was dated rows[W-1] but priced at rows[W]). Lets the portfolio
   * aggregator compare strategy vs B&H over the SAME dated window (F-2).
   * Absent on < 252-bar stubs.
   */
  bnhCurve?: number[]
  days: number
  confidenceAvg: number
  bnhReturn: number
  excessReturn: number
  /**
   * Q-136: BUY signals that could not be filled because the allocation was
   * worth less than one whole unit at the next open. An instrument with
   * entries here and no trades never took a position at all — its flat
   * equity curve is not a strategy result. aggregatePortfolio excludes it.
   */
  unaffordableEntries: number
}

interface PortfolioState {
  capital: number
  position: number
  avgCost: number
  peakEquity: number
  equityHistory: number[]
  /** Q-167: index-aligned with equityHistory; written only by pushMark. */
  positionValueHistory: number[]
  /** Q-167: index-aligned with equityHistory; written only by pushMark. */
  markDates: string[]
  dailyReturns: number[]
  closedTrades: Trade[]
  openTrade: Trade | null
  tradeWins: number
  tradeLosses: number
  /** Q-123/Q-124: net CASH, not summed percentage points. */
  grossProfit: number
  grossLoss: number
  confidenceSum: number
  confidenceCount: number
  /** Q-136: see BacktestResult.unaffordableEntries. */
  unaffordableEntries: number
}

/** UTC calendar day of a bar's unix-seconds timestamp — the date key of every mark. */
function dayKey(time: number): string {
  return new Date(time * 1000).toISOString().split('T')[0]
}

function newPortfolio(initialCapital: number, seedDate: string): PortfolioState {
  return {
    capital: initialCapital, position: 0, avgCost: 0,
    peakEquity: initialCapital,
    equityHistory: [initialCapital],
    positionValueHistory: [0],
    markDates: [seedDate],
    dailyReturns: [],
    closedTrades: [],
    openTrade: null,
    tradeWins: 0, tradeLosses: 0,
    grossProfit: 0, grossLoss: 0,
    confidenceSum: 0, confidenceCount: 0,
    unaffordableEntries: 0,
  }
}

/**
 * Mark-to-market equity.
 *
 * Q1-C-1 (Phase 14 S1): previously returned `capital + position * avgCost`
 * (cost basis), meaning equity never changed while a position was open. The
 * drawdown circuit breaker therefore fired only AFTER an exit, not while the
 * position was bleeding.
 *
 * Correct formula: `capital + position × currentMarketPrice`.
 * When no position is held (`position = 0`), both expressions are identical.
 *
 * Citation: Bacon, C. R. (2008). *Practical Risk-Adjusted Performance
 * Measurement*. Wiley. p 9 — "market value of holdings at today's prices".
 *
 * @param currentPrice  Latest bar close price for open-position mark-to-market.
 *                      Omit (or pass undefined) only when position is flat.
 */
function currentEquity(state: PortfolioState, currentPrice?: number): number {
  return state.capital + currentPositionValue(state, currentPrice)
}

/** The position term of `currentEquity` — split out so each mark can record it (Q-167). */
function currentPositionValue(state: PortfolioState, currentPrice?: number): number {
  return state.position > 0 && currentPrice != null && Number.isFinite(currentPrice)
    ? state.position * currentPrice
    : state.position * state.avgCost
}

/**
 * Append one equity mark — Q-167. The ONLY writer of equityHistory,
 * positionValueHistory and markDates after the seed, so the three stay
 * index-aligned by construction (five push sites used to write equity alone).
 *
 * @param markTime  Unix seconds of the bar the mark is DATED at (see
 *                  BacktestResult.equityDates for the convention).
 * @param price     Mark-to-market price for an open position; omit when flat.
 */
function pushMark(state: PortfolioState, markTime: number, price?: number): void {
  state.equityHistory.push(currentEquity(state, price))
  state.positionValueHistory.push(currentPositionValue(state, price))
  state.markDates.push(dayKey(markTime))
}

function isFinitePositivePrice(price: number): boolean {
  return Number.isFinite(price) && price > 0
}

/** Q-122: missing execution/valuation evidence invalidates the run, never a fill. */
function requirePrice(price: number, context: string): void {
  if (!isFinitePositivePrice(price)) {
    throw new RangeError(`Invalid backtest ${context} price: expected a finite positive number; received ${String(price)}`)
  }
}

/**
 * Q-130: a price can pass `requirePrice` and still destroy the accounting.
 * `Number.MAX_VALUE` is finite and positive, but `position * price` overflows
 * to Infinity, the fee is Infinity, and `proceeds - fee` is `Infinity -
 * Infinity` = NaN — which then enters `capital` and poisons every later mark.
 *
 * So the DERIVED quantity is checked, not only its inputs. Same contract as
 * Q-122 on the exit side: a required exit whose arithmetic cannot be
 * represented has not produced a worse result, it has failed to produce one.
 */
function requireFiniteAmount(value: number, context: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Invalid backtest ${context}: expected a finite number; received ${String(value)}`)
  }
}

/**
 * Close the current open position at `fillPrice` and book the trade.
 *
 * Phase 14 wave 35 (SSOT extraction): this exit-bookkeeping sequence was
 * INLINED FIVE TIMES in this file (trailing stop, 4× ATR lock stop, primary
 * stop, DD circuit breaker, SELL signal). The 12-line block was the largest
 * regression-hazard pattern in the engine — every copy is a place where a
 * future fix would have to be duplicated, and where the SAME bug could live
 * in N places (we saw this exact pattern with the F1.3 intraday-stop fix
 * during Phase 13, which had to be applied in two places).
 *
 * This helper handles:
 *   1. Compute proceeds, transaction cost, net proceeds
 *   2. Compute realized pnl% (side-aware — long vs short)
 *   3. Update tradeWins/Losses + grossProfit/Loss aggregates
 *   4. Credit capital
 *   5. Stamp openTrade with exitPrice + pnlPct
 *   6. Push the closed trade onto closedTrades
 *   7. Reset position / avgCost / openTrade to flat
 *   8. Push the new equity-history row (mark-to-market with the post-exit
 *      position, which is flat — so `currentEquity(state)` is exact)
 *
 * @param state      PortfolioState (mutated in place — internal helper only).
 * @param fillPrice  The realised exit fill (already gap-aware from
 *                   `evaluateStopHit` where applicable).
 * @param exitReason Q-133: which of the engine's exits closed it.
 * @param fillTime   Unix seconds of the bar whose price filled the exit.
 * @param markTime   Q-167: unix seconds the post-exit equity mark is dated at
 *                   (the signal bar for T+1 exits; the final bar at end of data).
 * @returns true when an exit happened; false if there was no open trade
 *                (defensive — callers gate on state.openTrade before calling).
 * @throws RangeError if an open position's required exit has no valid fill.
 *         Q-122: validate before mutating any accounting; postponing an exit
 *         would invent a different holding policy from incomplete price data.
 */
function closePosition(state: PortfolioState, fillPrice: number, exitReason: EngineExitReason, fillTime: number, markTime: number): boolean {
  const open = state.openTrade
  if (!open) return false
  requirePrice(fillPrice, `exit for ${open.ticker}`)
  const proceeds = state.position * fillPrice
  const txCost = proceeds * TX_COST_PCT_PER_SIDE
  const netProceeds = proceeds - txCost
  // Q-130. Checked here rather than after the mutations below purely for
  // clarity: the throw invalidates the whole run, so the two orderings are
  // observationally equivalent and a mutation swapping them survives by
  // design. `netProceeds` is the one that actually catches the reported
  // case — Infinity - Infinity is NaN, while `proceeds` alone is merely
  // Infinity — but both are asserted because they fail on different inputs.
  requireFiniteAmount(proceeds, `exit proceeds for ${open.ticker}`)
  requireFiniteAmount(netProceeds, `exit net proceeds for ${open.ticker}`)
  const pnlPct = open.action === 'BUY'
    ? (fillPrice - open.entryPrice) / open.entryPrice
    : (open.entryPrice - fillPrice) / open.entryPrice
  // F-4 (2026-07-06, owner-directed): win/loss classification is NET of the
  // round-trip transaction cost (2 × 11 bps/side ≈ 22 bps of entry notional),
  // so the backtest page's "net-profitable after those costs" Win Rate copy is
  // literally true. Previously a trade with 0 < pnl ≤ 22 bps counted as a win
  // even though it lost money after costs. `pnlPct` itself stays the raw price
  // move (it feeds profitFactor / avgTradeReturn and the trade log).
  // Q-123/Q-124: classify on exact net CASH, and accumulate the same quantity
  // the profit factor divides. `pnlPct` remains the raw price move for the
  // trade log and avgTradeReturn.
  const netCash = netCashPnl({
    action: open.action, shares: state.position,
    entryPrice: open.entryPrice, exitPrice: fillPrice,
  })
  if (netCash > 0) { state.tradeWins++; state.grossProfit += netCash }
  else { state.tradeLosses++; state.grossLoss += Math.abs(netCash) }
  state.capital += netProceeds
  open.exitPrice = fillPrice
  open.pnlPct = pnlPct
  open.exitReason = exitReason
  open.exitDate = dayKey(fillTime)
  open.netPnl = netCash
  state.closedTrades.push({ ...open })
  state.position = 0
  state.avgCost = 0
  state.openTrade = null
  pushMark(state, markTime)
  return true
}

// Moved to ./calendar so client components can read it without bundling the
// engine; re-exported here so every existing import keeps working.
export { tradingDaysPerYear } from './calendar'

/**
 * Q-180 — where each bar's signal gets its indicators.
 *   'precomputed' — the production path: causal indicator series computed ONCE
 *                   per instrument (lib/backtest/signalSeries.ts), read at bar i.
 *   'reference'   — the old per-bar recompute from the sliced history, kept so
 *                   the two can be compared on every fixture. Test-only.
 */
type SignalPath = 'precomputed' | 'reference'

/** Walk-forward backtest for a single instrument. */
export function backtestInstrument(
  ticker: string,
  sector: string,
  rows: OhlcvRow[],
  config: Partial<BacktestConfig> = {},
): BacktestResult {
  return runBacktestInstrument(ticker, sector, rows, config, 'precomputed')
}

/**
 * Q-180 — TEST-ONLY REFERENCE engine: recomputes every bar's signal from the
 * sliced history, the computation `backtestInstrument` must reproduce exactly
 * (`__tests__/backtest/q180-engineEquality.test.ts`). Quadratic in the history
 * length; not for product use.
 */
export function backtestInstrumentReference(
  ticker: string,
  sector: string,
  rows: OhlcvRow[],
  config: Partial<BacktestConfig> = {},
): BacktestResult {
  return runBacktestInstrument(ticker, sector, rows, config, 'reference')
}

function runBacktestInstrument(
  ticker: string,
  sector: string,
  rows: OhlcvRow[],
  config: Partial<BacktestConfig>,
  signalPath: SignalPath,
): BacktestResult {
  // I3 — the backtest boundary, which the invariant names first. A backtest is
  // the surface where synthetic data does the most damage, because the output
  // is a performance claim rather than a visibly wrong chart. Inspects the
  // VALUE, so it fires on the marker regardless of the producing module's name.
  assertNotSynthetic(rows, 'backtestInstrument rows')

  const cfg = { ...DEFAULT_CONFIG, ...config }
  const initialCapital = cfg.initialCapital
  const annualization = tradingDaysPerYear(ticker, sector)

  // Q-122: the final close values the result and B&H even when already flat or
  // returning a short-history stub. Empty histories retain their zero-price stub.
  const finalPrice = rows[rows.length - 1]?.close ?? 0
  if (rows.length > 0) requirePrice(finalPrice, `terminal for ${ticker}`)
  const lastBarDate = rows.length > 0 ? dayKey(rows[rows.length - 1].time) : null

  if (rows.length < 252) {
    return {
      ticker, sector,
      initialPrice: rows[0]?.close ?? 0, finalPrice,
      totalReturn: 0, annualizedReturn: 0,
      ...NO_SHARPE, avgGrossExposure: null, periodSplit: [],
      maxDrawdown: 0, winRate: null, profitFactor: 0, avgTradeReturn: 0,
      totalTrades: 0, closedTrades: [], openTrade: null,
      dailyReturns: [], equityCurve: [initialCapital],
      equityDates: [], positionValueCurve: [], lastBarDate,
      days: rows.length, confidenceAvg: 0,
      bnhReturn: 0, excessReturn: 0, unaffordableEntries: 0,
    }
  }

  // Q-167: the seed mark (initial capital, before any fill) is dated at the
  // last warm-up bar, so it never shares a date with signal bar W's mark.
  const state = newPortfolio(initialCapital, dayKey(rows[BACKTEST_WARMUP_BARS - 1].time))
  const closes = rows.map(r => r.close)
  const bars: OhlcBar[] = rows.map(({ open, high, low, close }) => ({ open, high, low, close }))

  // Pre-compute ATR for all bars (14-period, no look-ahead)
  const atrVals = atr(bars, 14)

  // Q-180: the signal's causal indicators, once for the whole series — value i
  // uses bars ≤ i only. This removes the per-bar indicator RECOMPUTE. The
  // per-bar history copies below (`slice(0, i + 1)`) remain and are still
  // O(n^2) in copying: flat per signal bar up to ~5,000 bars, dominant beyond
  // ~10,000 (red-team R2; reviews/q180-causal-indicators-once-2026-12-22.md).
  const signalSeries = signalPath === 'precomputed' ? precomputeSignalSeries(closes, bars) : undefined

  // Walk forward day by day (BACKTEST_WARMUP_BARS of warmup)
  // FIX C2 (Critical): Signal at today's close, execute at TOMORROW's open.
  // This eliminates the same-day look-ahead bias where signal and execution
  // used the same day's close price (physically impossible in live trading).
  // Institutional standard: signal end-of-day, execute at next-day open.
  // Execution friction (spread + slippage + commission) is carried SOLELY by
  // `txCost` = TX_COST_PCT_PER_SIDE (executionModel SSOT, 11 bps/side incl. a
  // 2 bps slippage component). F-9 fix (2026-07-06): the former 2 bps
  // ENTRY_SLIPPAGE_BPS price markup double-counted that slippage at entry
  // (~13 bps vs the 11 bps/side SSOT) and broke entry/exit symmetry — exits
  // fill at raw next-open with the same 11 bps/side cost.

  // F-2: B&H curve index-aligned with equityHistory. equityHistory gets exactly
  // one push per loop iteration (every branch, incl. the `continue` paths, pushes
  // once) after its [initialCapital] seed — so pushing the B&H mark once at the
  // top of each iteration keeps bnhCurve[k] ↔ equityHistory[k] by construction.
  // Dividends from the warmup are accumulated into the starting shares.
  // Q-167 F7 (MIGRATION): the seed mark is dated at the last warm-up bar, so it
  // is now PRICED there too — shares accrued through rows[W-1] × that close.
  // It was rows[W]'s value, so bnhCurve[0] === bnhCurve[1] and a dated window
  // starting at the seed silently skipped the W-1 → W move. Bar W's dividend is
  // now reinvested inside the loop like every later bar's; bnhCurve[k ≥ 1] is
  // unchanged.
  let bnhShares = 1
  for (let k = 1; k < BACKTEST_WARMUP_BARS; k++) {
    bnhShares = reinvestDividend(bnhShares, rows[k].dividend ?? 0, rows[k].close)
  }
  const bnhCurve: number[] = [bnhShares * rows[BACKTEST_WARMUP_BARS - 1].close]

  // D2 (2026-07-11): row index of the open position's entry FILL bar (i+1 at
  // the signal bar), for the label-matched time exit below. −1 when flat.
  // Mirrors the portfolio engine's OpenPosition.entryIdx convention (F-11).
  let entryFillBar = -1

  for (let i = BACKTEST_WARMUP_BARS; i < rows.length - 1; i++) {
    bnhShares = reinvestDividend(bnhShares, rows[i].dividend ?? 0, rows[i].close)
    bnhCurve.push(bnhShares * rows[i].close)
    const signalDate = dayKey(rows[i].time)
    // Use today's close for signal generation (data available at close)
    const signalPrice = rows[i].close
    // Execute at TOMORROW's open price (realistic execution model)
    const nextOpen = rows[i + 1].open

    // ── Q-125 (2026-09-21): dividends on shares the STRATEGY holds ──
    //
    // Every dividend read in this file fed the B&H comparator; the strategy's
    // own cash ledger never received one. A 500-share position spanning a $2
    // dividend had exactly the same return as a dividend-free control — $1000
    // of entitlement simply absent — while the benchmark it is measured
    // against DID collect. The accounting was asymmetric, and Q-126 widened
    // that gap by making the benchmark's side compound correctly.
    //
    // ENTITLEMENT ORDERING, which is the whole design question here. Fills
    // happen at `rows[i+1].open`, so the holding that exists at THIS point in
    // the iteration is the one that owned the shares through bar i's close —
    // i.e. before bar i+1's ex-date opened. Crediting here therefore gives:
    //   • held across the ex-date        -> entitled (credited exactly once)
    //   • SOLD at the ex-date open       -> entitled: owned before it opened
    //   • BOUGHT at the ex-date open     -> NOT entitled: the fill below has
    //                                       not happened yet, so there is no
    //                                       position to credit
    //   • flat                           -> nothing credited
    //
    // Paid as CASH, not reinvested: the strategy holds a fixed share count
    // until its exit, so there is no share to compound onto. `pnlPct` is
    // deliberately untouched — it remains the raw price move (Q-123/Q-124), so
    // dividends reach `totalReturn` through capital rather than through the
    // per-trade log.
    //
    // Safe against double counting: prices here are yahoo `close`, which is
    // split-adjusted and NOT dividend-adjusted (scripts/fetchBacktestData.mjs
    // takes `q.close`, not `q.adjclose`, and attaches each cash dividend to its
    // ex-date bar separately). Verified under Q-126.
    const exDivCash = rows[i + 1].dividend ?? 0
    if (exDivCash > 0 && state.openTrade && state.position > 0) {
      state.capital += state.position * exDivCash
    }
    // Entry price + slippage is computed only when opening a BUY (after signal below).
    // OhlcvRow has no `action`; using rows[i].action was always undefined and forced
    // the sell branch (downward slippage), biasing long entries optimistically.
    // Use only data up to today (no look-ahead bias in signal)
    const lookbackCloses = closes.slice(0, i + 1)
    const lookbackBars = bars.slice(0, i + 1)

    // ── D2 (2026-07-11): TIME EXIT — the only position-level exit ──
    // The former ATR-adaptive stop + trailing/break-even stops are RETIRED.
    // Measured on frozen data they inverted the dip edge (buy weakness, then
    // stop exactly where pullback noise lives): without them the engine's net
    // trade WR went 24.0% → 54.13% and total return 1× → 3.3× (R1 acceptance
    // experiment, reviews/RETHINK-2026-07-11/ + `npm run experiment:stop-removal`).
    // H-DECISION (2026-07-16): positions exit after
    // DEFAULT_TIME_EXIT_CONFIG.maxHoldDays bars (60 — decided on MAR, 4/4 OOS
    // segments vs the 20-bar incumbent; the Sharpe leg of that record was
    // exposure-confounded, Q-143/EX-5; see exitRules.ts doc +
    // hold-horizon-decision.json; the published label WR keeps its own 20d
    // horizon): observed at today's close, FILLED at tomorrow's open (T+1
    // symmetry with entries, same convention as the portfolio engine's
    // time_exit). The portfolio-level max-drawdown circuit breaker below
    // remains active.
    if (state.openTrade && entryFillBar >= 0 &&
        i - entryFillBar >= DEFAULT_TIME_EXIT_CONFIG.maxHoldDays) {
      // Q-122: all required exits share the fail-closed price contract.
      closePosition(state, nextOpen, 'time_exit', rows[i + 1].time, rows[i].time)
      entryFillBar = -1
      continue
    }

    // ── Portfolio max-drawdown circuit breaker ──
    // Q1-C-1: pass signalPrice so open-position loss is reflected mark-to-market.
    const eq = currentEquity(state, signalPrice)
    if (eq > state.peakEquity) state.peakEquity = eq
    const dd = (state.peakEquity - eq) / state.peakEquity
    if (dd >= cfg.maxDrawdownCap && state.openTrade) {
      // T+1 exit symmetry: the drawdown breach is OBSERVED at today's close (eq
      // above uses signalPrice), but the exit FILL is at TOMORROW's open
      // (nextOpen) — exactly like BUY entries. A same-bar close fill would be
      // look-ahead: you cannot transact at a close you have only just observed.
      closePosition(state, nextOpen, 'max_drawdown', rows[i + 1].time, rows[i].time)
      // Q-137: RE-ARM. The peak used to persist, so after one trip a later
      // position was typically still ≥25% below it and was closed at its first
      // check — a slow drain of round-trip costs behind a rule described as a
      // breaker. The peak now resets to the post-exit equity; later drawdowns
      // are measured from there or from any new mark-to-market high after it.
      // No cooldown: the next BUY may fill on the following bar. Chosen over a
      // one-way halt (which would silence an instrument for the rest of the
      // window on one bad trade) and over a cooldown (a new parameter with no
      // measured value); recorded in reviews/q133-…-2026-10-16.md. The breaker
      // has never fired on the committed fixtures, so no published figure moves.
      state.peakEquity = currentEquity(state)
      entryFillBar = -1
      continue
    }

    // ── Signal generation (uses today's close data, no look-ahead) ──
    const lookbackOhlcv = rows.slice(0, i + 1)
    const signal = resolveBacktestSignal(
      ticker, signalDate, signalPrice, lookbackCloses, lookbackBars, lookbackOhlcv, cfg, undefined, signalSeries,
    )

    if (signal.action === 'BUY' && !state.openTrade) {
      const kellyFrac = Math.min(signal.KellyFraction, 0.50)
      const allocation = state.capital * kellyFrac
      // Long entries fill at the raw next-open; friction is in txCost below (F-9).
      const entryPrice = nextOpen
      // Guard a corrupt next-open (0 / NaN / Infinity): sizing on it makes `shares`
      // Infinity or NaN — and the `shares <= 0` check below misses BOTH — which then
      // poisons `capital` and the entire equity curve / totalReturn with NaN. A bar
      // that can't be priced can't be traded: mark-to-market at today's close and skip.
      if (!isFinitePositivePrice(entryPrice)) {
        pushMark(state, rows[i].time, signalPrice)
        continue
      }
      // Q-130: `shares <= 0` misses Infinity and NaN. A legal but denormal
      // entry price (Number.MIN_VALUE is finite and positive, so it passes the
      // guard above) makes `allocation / entryPrice` overflow, and
      // Math.floor(Infinity) is Infinity — which then sizes an infinite
      // position and drives capital to -Infinity.
      //
      // An entry is discretionary, so the contract here is to SKIP the bar,
      // matching the unpriceable-entry guard directly above. Only a required
      // exit throws.
      const shares = Math.floor(allocation / entryPrice)
      if (!Number.isFinite(shares) || shares <= 0) {
        // Q-136: count the signal the sizing rule could not fill.
        if (shares === 0) state.unaffordableEntries++
        pushMark(state, rows[i].time)
        continue
      }
      const costBasis = shares * entryPrice
      // F-9 FIXED (2026-07-06, owner-directed re-baseline): entry fills at raw
      // next-open; `txCost` = 11 bps/side (executionModel SSOT, incl. slippage)
      // is the single source of friction — symmetric with the exit side.
      const txCost = costBasis * TX_COST_PCT_PER_SIDE
      state.capital -= (costBasis + txCost)  // buy at next-open + transaction cost
      state.position += shares
      state.avgCost = entryPrice
      state.openTrade = {
        date: signalDate, ticker, sector,
        action: 'BUY',
        entryPrice: entryPrice,
        exitPrice: 0,
        shares, value: costBasis,
        regime: signal.regime.label, dipSignal: signal.regime.dipSignal,
        confidence: signal.confidence, pnlPct: null, reason: signal.reason,
        exitReason: null, exitDate: null, netPnl: null,
        // FIX P12-H3: Use atrVals[i-1] (prior bar) not atrVals[i] — signal bar's own TR not yet closed
        // Q1-H-4: fallback is 1.0 (1% ATR) — consistent with the percent-scale convention.
        atrAtrPctAtEntry: Number.isFinite(atrVals[Math.max(0, i - 1)]) ? (atrVals[Math.max(0, i - 1)] / signalPrice) * 100 : 1.0,
        highestPriceAfterEntry: entryPrice,
      }
      state.confidenceSum += signal.confidence
      state.confidenceCount++
      // D2: fill bar for the label-matched time exit (entry fills at open i+1).
      entryFillBar = i + 1
      // Q1-C-1: pass entryPrice — position just opened at this price (mark-to-market = cost basis).
      pushMark(state, rows[i].time, entryPrice)

    } else {
      // Q1-C-1: HOLD (and, since D4 2026-07-11, SELL) — pass signalPrice so
      // equity reflects open-position mark-to-market.
      //
      // D4: the falling-knife SELL no longer exits positions. Verified on
      // frozen data (C6, `npm run experiment:sell-check`): bars where the SSOT
      // emits SELL have HIGHER forward 20d net WR than the always-buy base
      // rate in EVERY sample year — as a long-only exit it systematically sold
      // before rebounds; retiring it is no-regression (R4). The SELL signal
      // remains published for display/alerting; it just no longer drives the
      // engine's exits.
      pushMark(state, rows[i].time, signalPrice)
    }
  }

  // ── Final bar: close a remaining open position, or mark the cash ──
  // Phase 14 wave 35: bookkeeping via the shared closePosition primitive.
  // Q-167 F3 (MIGRATION): a curve that ended flat used to stop at the
  // penultimate bar's mark, so the dated portfolio window ended one session
  // before the data while every open-at-end member had a final-bar mark. A
  // flat member's equity at the final bar is its cash — observed, not filled
  // forward — so it is marked there too. It equals the previous mark, so it
  // adds one zero return to `dailyReturns` (per-instrument Sharpe/Sortino move
  // by that one observation for instruments that end flat).
  const lastTime = rows[rows.length - 1].time
  if (state.openTrade) {
    closePosition(state, finalPrice, 'end_of_data', lastTime, lastTime)
  } else {
    pushMark(state, lastTime)
  }
  // Mirror the final equity mark so bnhCurve stays index-aligned.
  bnhShares = reinvestDividend(bnhShares, rows[rows.length - 1].dividend ?? 0, finalPrice)
  bnhCurve.push(bnhShares * finalPrice)

  // Q-167: pushMark is the only writer, so this cannot fire unless a future
  // edit appends to one series directly — which would silently re-date marks.
  if (state.markDates.length !== state.equityHistory.length ||
      state.positionValueHistory.length !== state.equityHistory.length ||
      bnhCurve.length !== state.equityHistory.length) {
    throw new Error(`backtestInstrument(${ticker}): mark series out of alignment ` +
      `(equity ${state.equityHistory.length}, dates ${state.markDates.length}, ` +
      `position ${state.positionValueHistory.length}, bnh ${bnhCurve.length})`)
  }

  const finalEquity = state.capital
  const days = rows.length
  // F1.6 (Phase 13 S2): annualization uses tradingDaysPerYear() — 252 for
  // equities, 365 for crypto. Previously hardcoded 252 understated crypto
  // Sharpe by sqrt(252/365) ≈ 17% and overstated annualized return by ~4-5%/yr.
  //
  // MIGRATION NOTE — Q110-Q1 (2026-09-05), sibling of the bnhReturn fix below.
  // `years` divided `rows.length` (1254 bars on the standard fixture), but
  // `totalReturn` is earned over `rows.length - BACKTEST_WARMUP_BARS` (1054).
  // Annualizing a 1054-bar return across 1254 bars UNDERSTATES it. Measured
  // over all 56 fixtures: mean 0.082pp, max 0.454pp (AVGO) — small because the
  // strategy is flat much of the time, but it is a rendered figure AND the
  // default sort key of `components/backtest/InstrumentTable.tsx:29`.
  // `days` still reports the LOADED history length; only the exposure window
  // is annualized.
  const tradedBars = Math.max(0, rows.length - BACKTEST_WARMUP_BARS)
  const years = tradedBars / annualization
  const totalReturn = (finalEquity - initialCapital) / initialCapital
  const annualizedReturn = years > 0 ? (1 + totalReturn) ** (1 / years) - 1 : 0
  // MIGRATION NOTE — Q110-Q1 (2026-09-05). This was `computeBuyAndHoldReturn(rows)`:
  // buy-and-hold measured from bar 0 over the FULL history, while `totalReturn`
  // is earned from bar 200 onward. `excessReturn = totalReturn - bnhReturn` then
  // subtracted 1254 bars of market return from 1054 bars of strategy return, and
  // it is RENDERED in three components (InstrumentTable, AnalysisTab,
  // PeriodSplitPanel). Measured over all 56 fixtures: mean |Δ excess| = 40.36pp,
  // worst NFLX −230.87pp, and 2 instruments (UNH, PEP) had excess of the WRONG
  // SIGN — displayed orange/underperforming when they outperformed.
  //
  // Why the slice and not the bnhCurve endpoints: `bnhCurve`'s last mark used to
  // track `equityCurve`, landing on bar len-2 when the strategy ended flat and
  // len-1 when a position was still open, so the BENCHMARK's end date floated
  // with the STRATEGY's final holding. Q-167 F3 ended every curve at len-1, and
  // F7 starts bnhCurve at bar W-1 (its seed date); the slice still spans
  // [200, len-1] unconditionally, which is exactly `totalReturn`'s window —
  // the curve's window starts one bar earlier (the dated portfolio window's
  // seed date), so the two are deliberately not interchangeable.
  //
  // `engine.ts` F-2 already made this correction for the PORTFOLIO aggregate and
  // named this field as the mismatched-window legacy it routed around; the
  // per-instrument value kept the defect for the rows the UI renders.
  const bnhReturn = computeBuyAndHoldReturn(rows.slice(BACKTEST_WARMUP_BARS))

  // Equity curve metrics
  let peak = initialCapital, maxDd = 0
  for (const eq of state.equityHistory) {
    if (eq > peak) peak = eq
    const d = (peak - eq) / peak
    if (d > maxDd) maxDd = d
  }

  // Raw equity returns, reported as `dailyReturns`. Since Q-143 they are NOT
  // the Sharpe/Sortino input (see the excess construction below).
  const dailyReturns: number[] = []
  for (let i = 1; i < state.equityHistory.length; i++) {
    const ret = (state.equityHistory[i] - state.equityHistory[i - 1]) / state.equityHistory[i - 1]
    if (Number.isFinite(ret)) dailyReturns.push(ret)
  }

  // Win rate
  const closed = state.closedTrades
  // Q-167 (QV-2): null, not 0, when nothing closed — see BacktestResult.winRate.
  const winRate = closed.length > 0 ? state.tradeWins / closed.length : null
  const profitFactor = state.grossLoss > 0 ? state.grossProfit / state.grossLoss : state.grossProfit > 0 ? Infinity : 0
  const avgTradeReturn = closed.length > 0 ? closed.reduce((s, t) => s + (t.pnlPct ?? 0), 0) / closed.length : 0

  // ── Q-143: Sharpe/Sortino on excess return over INVESTED capital ──────────
  // MIGRATION NOTE (2026-12-05). Was ((mean(r) − rf_d)/sd(r))·√q on the daily
  // equity returns, and Sortino against rf_d: the idle marks earn 0
  // in this ledger (per-instrument time in market ~23% on the committed
  // fixtures) and were charged the risk-free rate anyway, so every
  // mostly-flat instrument read negative whatever its positions did (median
  // −2.0 on the committed fixtures). Sharpe (1994) measures the differential
  // return over the financing the position displaced: with idle cash at 0
  // that is D_t = r_t − w_{t−1}·rf_d. rf is NOT credited in the ledger — that
  // would move totalReturn on an assumption.
  //
  // Window: from the first signal-bar mark (index 1), the window `bnhReturn`
  // and the B&H comparator use (Q110-Q1 / Q-167 R7); the seed → first-bar
  // interval is initial capital before any fill. F1.6: the periodicity is the
  // instrument's own calendar. The comparator is this instrument's B&H on the
  // same construction with w = 1, over the same intervals — the Sharpe is not
  // reported without it (lib/backtest/sharpeReport.ts).
  const rf = backtestRiskFreeRate() // Q-143 R1: the static constant, never a live FRED value
  const rfDaily = rf.annual / annualization
  const eqW = state.equityHistory.slice(1)
  const pvW = state.positionValueHistory.slice(1)
  const bnhW = bnhCurve.slice(1)
  const profile = exposureProfile(state.equityHistory, state.positionValueHistory)
  const avgGrossExposure = profile?.avgGross ?? null
  const sharpeFields = pairedSharpeFields(
    excessReturns(eqW, pvW, rfDaily),
    excessReturns(bnhW, bnhW, rfDaily),
    {
      periodsPerYear: annualization,
      rfAnnual: rf.annual,
      rfSource: rf.source,
      comparator: `${ticker} buy-and-hold (dividends reinvested), fully invested, same marks`,
      windowStartDate: state.markDates[1] ?? null,
      avgGrossExposure,
    },
  )
  const periodSplit = splitIntoPeriods({ equity: eqW, positionValue: pvW, bnh: bnhW }, annualization, rf.annual)

  return {
    ticker, sector,
    initialPrice: rows[0].close, finalPrice,
    totalReturn, annualizedReturn,
    ...sharpeFields,
    avgGrossExposure,
    periodSplit,
    maxDrawdown: maxDd, winRate, profitFactor, avgTradeReturn,
    totalTrades: closed.length, closedTrades: closed,
    openTrade: null,
    dailyReturns,
    equityCurve: state.equityHistory,
    equityDates: state.markDates,
    positionValueCurve: state.positionValueHistory,
    lastBarDate,
    bnhCurve,
    days, confidenceAvg: state.confidenceCount > 0 ? state.confidenceSum / state.confidenceCount : 0,
    bnhReturn, excessReturn: totalReturn - bnhReturn,
    unaffordableEntries: state.unaffordableEntries,
  }
}
