# Diagnosis — backtest execution realism (execution-realism specialist, Opus 5.5)

All figures: a63199e fixtures (four weekly refreshes behind origin/main), production regime-only path
(`QUANTAN_USE_ENHANCED_SIGNAL=0`) unless marked dev/enhanced. Evidence: `evidence/exec-*`. Transcribed by the manager
from the specialist's final message (condensed; every file:line, number and acceptance criterion preserved).

Reproduction: production path 232 trades, net WR 62.07%, return +3.74%, B&H +119.97%, API Sharpe −7.48, MAR 1.24.
Dev/enhanced path reproduces the manager's render exactly (+1.55%, B&H +122.28%, WR 73.2% on 56, MaxDD 0.355%, MAR
1.00). `ex2b`/`ex4` combine by date and are the basis for every Sharpe and capacity number; `ex1` combines by array
position like the engine and is contaminated by EX-4.

Verdict: today /api/backtest shows portfolio Sharpe −7.48 (per-instrument median −2.01). The correct date-aligned
excess-return construction gives gross 1.10 → net 1.05 at $5.5m (55 × $100k, ~$0.19m deployed on average), 1.04 at
$100m, 0.92 at $10bn (square-root impact Y=1; largest order 19% of 20-day ADV). Holding the same 55 names gives 0.97;
difference +0.09, SE 0.34, z ≈ 0.26 — indistinguishable from the basket, consistent with CLAUDE.md's t ≈ 0.17.

## 1. Findings

### EX-1 · Win-rate card coloured against 50%; measured null 58.7% · MEDIUM-HIGH · LIVE
`components/backtest/KeyMetricsStrip.tsx:113` emerald when `winRate > 0.5`. Production 144/232 = 62.07%, Wilson 95%
[55.7%, 68.1%]. Same-mechanics base rate (every bar, T+1 open, 60-bar exit at the open, net 2×11 bps, same 55 names
and window) 58.7% (n = 57,030); all 55 names entered on the strategy's own entry dates 58.5% → selection adds ~+3.6pp
and the base rate is inside the interval. 190 distinct entry dates, busiest month (2025-03) 13 trades. 17 of 232
are `end_of_data` marks (11 wins; excluding them 61.9%). Notional-weighted 61.9%. Dev/enhanced 73.2% on 56 (Wilson
[60.4%, 83.0%]) vs 59.5% on its own entry dates. Fix: pure `engineBaseRate(rowsByTicker, holdBars, costs)` reusing the
`netCashPnl` break-even; payload `baseRateWinRate` + Wilson interval; colour relative to the base rate (neutral when
inside the interval); subtitle "base rate 58.7%". S. Not gated. (Same finding as QV-2; one implementation.)

### EX-2 · 96.6% of capital idle, never stated; drawdown, MAR and "Excess vs B&H" measure that, not the strategy · HIGH · LIVE
Mechanism: each instrument its own $100k sleeve (`signalTypes.ts:51`); regime path sizes entries at 15% of sleeve
cash (`strategyConstants.ts:54`, `signals.ts:336-341`, `core.ts:533-534`), whole shares (`core.ts:554`); one position
per instrument (`core.ts:532`); 60-bar exits; 4.2 trades and 22.4% time-in-market per instrument → average gross
exposure 3.44% of combined capital (max 8.1%; some position open 98.5% of days). Entries use 14.1–15.0% of sleeve
equity — rounding is not the cause. Dev/enhanced: 25% half-Kelly × 5.2% time = 1.24%.
- "Excess vs B&H −116pp" compares 3.4% exposure with a 100%-invested basket. Like-for-like (dated, idle cash 0):
  strategy +3.71%; basket on the strategy's exposure path +3.55% (selection +0.16pp); constant-average-exposure basket
  ≈ +2.7–4.0%. Real excess within ±1pp of zero. Per-instrument "Excess": 50 of 55 negative, mean −113.5pp
  (`InstrumentTable.tsx:156-157`, `AnalysisTab.tsx:177-178`), same cause.
- "Max Drawdown −0.7% (portfolio peak-to-trough)" is a mostly-cash drawdown; basket 16.35% (array-aligned).
- "Return / Max DD 1.24" cyan because ≥ 1 (`KeyMetricsStrip.tsx:96`); basket MAR 1.22 (array-aligned).
- Disclosure: only "15% of cash" in the rules table (`strategyDescription.ts:109-115`).
Fix: pure `exposureProfile(closedTrades, rows)` (average/max gross exposure, time in market, deployed capital);
"Average invested: 3.4% of capital" under Portfolio Return; relabel "Return on capital (idle cash earns 0%)";
comparators: timing-matched basket Σ w_{t−1}·R^basket_t (isolates selection) and basket Sharpe on the Q-143
construction; colour MAR and drawdown relative to the shown basket values. M. Benchmark §1b unchanged; displayed
excess moves −116pp → ~0. Not gated.

### EX-3 · Q-143: the correct Sharpe is far higher, so it must not ship alone · HIGH · LIVE · owner-gated
Per-instrument Sharpe at `InstrumentTable.tsx:145`, `AnalysisTab.tsx:158-165`, `PeriodSplitPanel.tsx:84`; portfolio
Sharpe/Sortino in the payload. Today the hurdle is (mean(r) − rf_d)/sd on a ~97%-cash ledger at 0 (`core.ts:676-685`,
`engine.ts:202-211`, `periodSplit.ts:70`, `portfolioBacktest.ts:611-616`). Measured change: portfolio −7.48 → +1.05
(dated); per-instrument median −2.01 → +0.28 (own B&H median 0.42); Sharpe ≥ 0: 0 → 42; ≥ 1 (emerald): 0 → 2 (own
B&H: 5); 21 of 55 beat their own B&H. The fix raises the headline by ~8.5 Sharpe units — the case I5 warns about.
Baseline §1e and §2/§2b portfolio-engine Sharpes move up and need a migration note and owner sign-off.

### EX-4 · Array-position combine also misaligns the 16 instruments still holding at the end · MEDIUM · LIVE
`core.ts:607-612` pushes one extra equity point when a position is open at the end; curve lengths {1094: 1 (CAT),
1098: 38, 1099: 16}; flat curves end 2026-10-15, open ones 2026-10-16; `engine.ts:166-171` aligns from the end by
index → 16 of 55 one session off for the whole history, on top of CAT's 5; also shifts `bnhAvg` (`engine.ts:233-234`).
Measured array-aligned vs dated: basket lag-1 autocorrelation +0.338 vs −0.017; strategy +0.261 vs −0.094; basket
iid excess Sharpe 1.29 vs 0.97; strategy (Q-143 construction) 1.42 vs 1.05 → after Q-143 the misalignment would
overstate Sharpe by ~0.37. A CAT-only trim leaves these 16 off; align by date (`equityDates`). S inside QV-5.
API Sharpe −7.48 → −5.60 before Q-143; `bnhAvg` 119.97% → 117.36%.

### EX-5 · The Sharpe half of the H-decision evidence is exposure-driven; the decision stands on MAR · MEDIUM · LIVE (docs/default) · owner-gated
`scripts/experiments/hold-horizon-decision.ts:168` compares `runPortfolioBacktest` Sharpe with the idle-cash hurdle;
SR = μ/σ − rf/(w̄σ) rises with exposure; H60 had more exposure in every segment (avgExposureProxy 4.89 vs 3.36, 4.68
vs 3.18, 4.85 vs 3.79, 3.48 vs 3.15) and all Sharpes are negative. "H60 beat H20 on both Sharpe and MAR in 4/4"
(`reviews/invariants-baseline.md:172`) overstates; the MAR leg alone gives 4/4 (0.641 > 0.506, 0.249 > −0.272,
0.468 > 0.016, 0.081 > 0.067; 2026H1 margin 0.014), so the pre-registered "Sharpe OR MAR ≥ 3/4" rule still passes.
Fix: re-run after Q-143; record both constructions and exposure; reword §1e. S.

### EX-6 · Whole-unit rounding excludes BTC and hides a 365-day annualisation trap · MEDIUM · LATENT
Only BTC is unaffordable (167 BUY signals, 0 trades production; 1 signal dev); no equity excluded (highest close LLY
$1,280 vs $15k allocation; worst residual ~8.5% of one allocation). With BTC fractional (prices ÷1000), `engine.ts:151`
switches the portfolio to 365-day annualisation: span 4.34 → 2.99 "years", 7-day curves summed with 5-day by index;
annualised return 0.85% → 1.25% (+47% relative) for total 3.74% → 3.78%; MAR 1.24 → 1.85; Sharpe −7.48 → −5.60. Fix:
fractional units per asset class only after the dated combine; years = elapsed days / 365.25 on the dated calendar.
S. Upward/flattering if done before the dated combine.

### EX-7 · The disclosed 25% drawdown breaker cannot fire · LOW-MEDIUM · LIVE (disclosure)
`strategyDescription.ts:124` lists it (`core.ts:502-526`); one 15% position loses at most ~15% + costs; largest
per-instrument drawdown 10.26% (TSLA); worst trade −36% costs its sleeve 5.4%. Fix: state reachability
(`POSITION_FRACTION < maxDrawdownCap` ⇒ "cannot trigger on a single position") or remove the row. S.

### EX-8 · Flat 11 bps/side with no size/volatility/ADV scaling; no capacity surface · LOW now · LIVE
`executionModel.ts:16-20`, `core.ts:312,565`. At current size costs are conservative (largest order 0.01% of ADV;
gross 3.85% → net 3.71%). Net Sharpe by AUM (dated excess, Y=1 / Y=0.5): $5.5m 1.05/1.05; $100m 1.04/1.05;
$1bn 1.01/1.03; $10bn 0.92/0.99 (largest order 18.9% of ADV); $100bn 0.64/0.85. Falls below the basket (0.97) around
$5–10bn nominal; every difference within one SE (0.34). Above ~$1bn the model is optimistic (full-day-ADV
square-root law applied to opening-auction fills). Fix: half-spread + fees + Yσ√(Q/ADV) (Almgren et al. 2005;
Tóth et al. 2011); `capacityCurve` in the API vs deployed capital. M.

### EX-9 · CI label benchmark uses different fill/cost conventions than the engine · LOW · LIVE (CI)
`benchmark-signals.ts:170-176` enters at the next close, holds 20; engine next open, 60. Wins via
`netReturnAfterCosts` = r − 2c (`executionModel.ts:37-41`), the approximation Q-123 removed from the engine (exact
break-even 2c/(1−c)); 2 of 60,835 observations fall in the gap. Not a P0 under F-4. Fix: document; optionally exact
break-even. S.

### EX-10 · /portfolio reads a missing key and says "never run" · LOW · LIVE
Same as RP-3 (`app/portfolio/page.tsx:23` reads `ranking`; the file has `isRanking`, `oosValidation`,
`selectedConfig`). Fix: zod schema, MISSING with reason.

## 2. Q-143 design
Sharpe (1994) is defined on the differential return D_t = R_p,t − R_f,t where R_f is the financing alternative.
Uninvested capital pays no financing; with idle cash credited at 0, **D_t = r_t − w_{t−1}·rf_d,t**,
w_{t−1} = position market value / equity at the previous mark. Equivalent to crediting the cash sleeve with rf in the
ledger; leverage-invariant. Do NOT credit rf in the ledger (it would move "Portfolio Return" 3.7% → ~25% on an
assumption); if a "with T-bill yield" figure is wanted, use point-in-time FRED DTB3 and treat the comparator the same.
With w̄ ≈ 3.4%, a 1pp rf error moves the strategy's annual excess ~0.03pp; the w = 1 basket bears rf fully (~0.05
Sharpe per pp), so the rf fallback flag (RP-9/DV-8) matters for the comparator.

Functions: (1) new pure `lib/quant/excessSharpe.ts` citing Sharpe (1994), Lo (2002), Jobson & Korkie (1981), Memmel
(2003): `excessReturns(equity, positionValue, rfDaily)`; `sharpe(D, periodsPerYear)` iid √q; `loEta(D, q, K)` =
q/√(q + 2Σ_{k=1..K}(q−k)ρ̂_k) (Lo 2002 eq. 13–14, K = 10); `sharpeDiffZ(Da, Db)` =
(SR_a − SR_b)/√((2 − 2ρ + ½(SR_a² + SR_b² − 2ρ²SR_aSR_b))/T) (Ledoit & Wolf 2008 HAC later). (2) `core.ts`: per-mark
`positionValueCurve` + `equityDates`; Sharpe/Sortino (`:676-694`) on D_t; Sortino & van der Meer (1991) on D, idle
days D = 0 no longer downside. (3) `engine.ts:194-211` on a date-aligned combine (W_t = ΣP/ΣE) with comparator
fields. (4) `periodSplit.ts:70` and `PeriodSplitPanel.tsx:120-121` (its "idle cash … negative Sharpe" sentence becomes
false — rewrite in the same commit). (5) `portfolioBacktest.ts:605-616`.

Headline: min(iid, Lo); dated strategy iid 1.05, Lo K=1 1.17, Lo K=10 1.25 → headline 1.05; never let an upward Lo
factor become the headline; Lo only after dating (array-aligned it would "correct" the artificial ρ1 = +0.26, 1.42 →
1.15).

Must ship together (else a measurement becomes an implied claim of skill, I5): `comparatorSharpe` (basket, same
construction, dividends reinvested, w = 1: 0.97); `timingMatchedReturn` Σ w_{t−1}·R^B_t (3.55% vs 3.71%);
`sharpeDiffZ` (+0.09, SE 0.34, z ≈ 0.26); `avgGrossExposure` 3.44%, `maxGrossExposure` 8.1%, `timeInMarket` (22.4%
per instrument; 98.5% any), deployed capital; per instrument Sharpe beside its own B&H excess Sharpe (21 of 55
higher); AnalysisTab's ≥ 1 emerald rule compares against that comparator, not against 1.

Expected change: portfolio −7.48 → +1.05; per-instrument median −2.01 → +0.28; PeriodSplit Sharpes rise; §1b label
floors unchanged; §1e and §2/§2b portfolio-engine Sharpes change (migration note + owner sign-off). Implement only on
the dated combine.

## 3. Sound
Fills: signal on bar-i close; entries, time exits, breaker exits at bar i+1 open (`core.ts:436-437, 497, 512, 536`);
entry gaps filled at the gapped open (median |open(i+1)/close(i) − 1| 0.51%, p90 2.16%, max 20.1%); `end_of_data` mark
at the final close charges exit cost (17/232; WR 61.9% without). Gap-through stops fill at the open, stop checked before
target (`exitRules.ts:195-217`) — latent (shipped config stops 0). Costs on both legs on actual notional
(`core.ts:312, 565`; `netCashPnl` `:134-141`), exact break-even 2c/(1−c); no F-4 regression (core, `engine.ts:109-111`,
TradeLog). Benchmark pinned to regime-only (`benchmark-signals.ts:9`). Dividends: no double count — fetch stores
`q.close` (`fetchBacktestData.mjs:107`) with dividends separate (`:93-109`), dividend amounts split-adjusted (NVDA
0.004 pre-2024-split; WMT 0.1833 = 0.55/3); strategy credits cash across ex-dates (`core.ts:469-472`), B&H reinvests
(`:51-67`) — both total-return. The `core.ts:24` comment ("split-adjusted close embeds most dividend effect") is wrong;
behaviour right (comment fix only). Warehouse load path drops dividends (`dataLoader.ts:81`, latent). 0 zero-volume
bars among 60,385 traded; annualisation on traded bars (`core.ts:629-632`). Long-only, max gross 8.1%, no leverage.

## 4. Proposed packages
- **WP-A Q-143 construction** (with or after QV-5): new `lib/quant/excessSharpe.ts`; `core.ts`, `engine.ts`,
  `periodSplit.ts`, `portfolioBacktest.ts`; `AnalysisTab.tsx`, `InstrumentTable.tsx`, `PeriodSplitPanel.tsx`; new
  `__tests__/backtest/q143-excess-sharpe.test.ts`. Tests: 99% cash at 0 + 1% compounding at rf_d → excess Sharpe ≈ 0;
  leverage invariance k ∈ {0.5, 2} to 1e-9; zero-trade Sharpe null; `loEta` ρ = 0 → √q and AR(1) matches Lo eq. 17 to
  1e-6; every non-null `sharpeRatio` carries non-null `comparatorSharpe` and `sharpeDiffZ`; committed fixtures
  portfolio Sharpe in [0.8, 1.3], comparator in [0.8, 1.2] (ranges survive the weekly refresh). `npm run benchmark`
  §1b byte-identical.
- **WP-B disclosure and comparators**: new `lib/backtest/exposure.ts`, `lib/backtest/engineBaseRate.ts`;
  `app/api/backtest/route.ts`, `KeyMetricsStrip.tsx`, `app/backtest/page.tsx`, `strategyDescription.ts`; tests:
  `exposureProfile` one 15% trade held 60 of 1,000 bars → ≈ 0.009; `engineBaseRate` = hand-computed 3-bar value;
  winRate 0.55 with base 0.587 not emerald; "Average invested" and comparator MAR render; breaker row says "cannot
  trigger on a single position" when `POSITION_FRACTION < maxDrawdownCap`; payload has `avgGrossExposure`,
  `baseRateWinRate`, `winRateCI`. Render with `QUANTAN_USE_ENHANCED_SIGNAL=0`.
- **WP-C research record** (after WP-A): `scripts/experiments/hold-horizon-decision.ts`,
  `workspace/optimization-runs/hold-horizon-decision.json`, `reviews/invariants-baseline.md` (§1e, §2b notes);
  schema test `__tests__/backtest/hold-horizon-record.test.ts`.

## 5. Owner questions
1. Publish the Q-143 Sharpe at all on a 3.4%-exposure strategy? If yes, only beside the basket's 0.97 and z ≈ 0.26;
   else show only "indistinguishable from holding the universe".
2. "Excess" comparator: timing-matched basket, constant-exposure basket, or both?
3. Fractional units for crypto (and equities)? Not before the dated combine.
4. Gross US dividends credited to both strategy and B&H; withholding for a Singapore-resident user not modelled
   (B&H has ~30× the dividend exposure). Net-of-withholding option?
5. Local dev renders the research-only enhanced path by default (`lib/featureFlags.ts:21-22`); default dev to
   production parity?
6. Approve rewording the H-decision record (§1e)?
