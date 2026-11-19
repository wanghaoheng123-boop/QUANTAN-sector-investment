# Diagnosis — portfolio risk analytics (risk-portfolio specialist, Opus 5.5)

Read copy: HEAD `a63199e`. Evidence: `evidence/risk-demo.ts` (seeded mulberry32) and its captured output
`evidence/risk-demo.out`. Re-run from a checkout root: `npx tsx --tsconfig tsconfig.json <path>/risk-demo.ts`.
The subagent could not write its own report file (harness restriction); the manager transcribed this from its
final message. Wording is condensed; every file:line, number and acceptance criterion is preserved.

## What is live

- LIVE product consumers: `lib/scenarios/engine.ts` → `/risk/scenarios`; `lib/portfolio/tailRiskAlerts.ts` →
  `components/risk/TailRiskBanner.tsx` on `/portfolio`; `lib/quant/kelly.ts` →
  `components/stock/quantlab/tabs/TechnicalsTab.tsx` + `lib/backtest/signals.ts`; `lib/quant/correlation.ts` →
  `lib/backtest/portfolioBacktest.ts`; `lib/quant/riskFreeRate.ts` → `lib/options/chain.ts` + backtest.
- LATENT (test-only importers): `lib/portfolio/var.ts`, `stressTest.ts`, `diversification.ts`, `factorAttribution.ts`,
  `greeks.ts`, `tracker.ts`.
- No portfolio/risk/scenario API route exists and the product has no way to enter positions; both risk pages
  compute from module constants.
- A second, divergent VaR lives inline at `lib/backtest/portfolioBacktest.ts:649-657` (F1.20 gates n≥100 @95%,
  n≥250 @99%); its `varMetrics` output is rendered nowhere.

## 1. Findings

### RP-1 · `/risk/scenarios` renders hand-typed positions × hand-typed shocks as a real-looking risk table · HIGH · LIVE
Reached from the global nav ("Risk Scenarios — Stress tests and drawdown paths", `components/SiteNav.tsx:103`).
- Positions: `app/risk/scenarios/page.tsx:5-8` `DEMO_POSITIONS`. Shocks: `lib/scenarios/engine.ts:47-54`, bare
  literals with no source/date/window. Two hand-typed shock tables in the repo disagree: GFC −35%
  (`engine.ts:51`) vs `spyDrawdown` −56.5% (`lib/portfolio/stressTest.ts:34`); COVID −30% (`:52`) vs −33.9% (`:42`).
- Δ and Vega are identical on every row by construction: `engine.ts:107-111` sums the UNSHOCKED Greeks
  (pinned by `__tests__/scenarios/engine.test.ts:18`), shown in per-scenario columns as if post-shock.
  Δ=150 adds 100 SPY shares to 50 AAPL shares (per-underlying deltas mixed; Hull 2017 §19). Vega −1500 includes
  −2000 vega on a plain share line.
- "Fed +100bps": no position supplies `rho`, so the rate leg is 0; the −2,025 comes from hand-picked −3% spot and
  +0.15 vol shocks. "VIX +50%": `volPct: 0.50` is applied as +50 vol points (`engine.ts:25`) where a 50% relative
  rise from VIX 20 is +10 points — the vol leg is ~5× overstated; COVID uses +100 points.
- No beta mapping (every holding takes the index shock 1:1); horizon fixed at one day (`dT = 1/252`, `:83`) even for
  "2008-style".
- Fail-open on a short book: `portfolioPnlPct: nav > 0 ? pnl/nav : 0` (`:117`) — a short-only book shows 0%.
- No currency/units; money float rendered with `toFixed(0)` (`page.tsx:34`).
- HEAD values: 2008-style −22,200 / −37.00%; caption "Phase 16" (`page.tsx:17`). (The manager's first reading,
  "−22,250 / Phase 9", was misread from a downscaled screenshot.)
- Invariants: I1 — every number lacks provenance and "2008-style"/"COVID crash" imply a measured history that does
  not exist. I3 — precedent `app/portfolio/factor-attribution/page.tsx:1-21` refused to render for this reason; this
  page is a live instance of I3's named "unbranded fabricator" residual (existing gap, not a regression).
- Fix (owner picks): REFUSE (factor-attribution precedent: "Not available — this platform holds no positions",
  keep the engine) or LABEL (ILLUSTRATIVE badge; per-shock `source` `{kind:'hypothetical'}` or
  `{kind:'historical', series, window}` measured not typed; remove per-row Δ/Vega and show one current-exposure
  line in dollar delta per underlying; vol shocks in vol points; drop the rate label when no position carries rho;
  `—` with reason when nav ≤ 0).
- Files: `app/risk/scenarios/page.tsx`, `lib/scenarios/engine.ts`, `__tests__/scenarios/engine.test.ts`.
  Effort S (refuse) / M (label). **Owner-gated** (product decision, analogous to Q-089; wiring real positions is Q-083).

### RP-2 · `engine.ts` docstring states false limitations and omits the real ones · MEDIUM · LIVE path
`engine.ts:7-17` says `portfolioPnl` "is delta × dS only" — `:90-96` computes the full Taylor sum
Δ·dS + ½Γ·dS² + ν·dσ + θ·dt + ρ·dr. `:18-23` says `.greeks` mixes pre/post-shock quantities — `:107-111` sums plain
Greeks. `:28-32` names a "Phase 16 acceptance" already met. Real limitations (no rho supplied, vol units vs labels,
no beta mapping, one-day horizon, cross-underlying delta sum) are undisclosed. Fix: rewrite to describe the code.
S. Not gated.

### RP-3 · `/portfolio` reads a schema the producer stopped writing; the obvious fix is an I5 trap · MEDIUM · LIVE
`app/portfolio/page.tsx:6-9,23,54` reads `ranking[0]` and `computedAt`; the producer writes `isRanking` and
`timestamp` (`scripts/portfolio-backtest.ts:434`); the committed `scripts/portfolio-backtest-results.json`
(2026-07-16, v2.0-q076) has neither key, so `best` is always undefined and the page always says "Run
`npm run portfolio:backtest`" (running it changes nothing). `:14-17` is an unvalidated cast with silent
`catch { return null }`. TRAP: repairing via `isRanking[0]` would render an in-sample-selected "Best config"
(WR 60.22% in emerald) with no OOS/trials/DSR — FORBIDDEN and an I5 break. The file's `oosValidation` block is
58 trades, Sharpe 0.158. Fix: zod-parse; `—` with reason on mismatch; never render an IS "best"; if anything, the
OOS block with n + trial count + the I5 permitted sentence, else remove the card. S. **Owner-gated** (I5/Q-083).

### RP-4 · Global nav promises capabilities the pages lack · MEDIUM · LIVE (every page)
`components/SiteNav.tsx:101` "/portfolio — Holdings and performance" (no holdings input exists); `:102`
"factor-attribution — OLS factor decomposition" (page renders "Not available", `factor-attribution/page.tsx:27-32`);
`:103` "/risk/scenarios — Stress tests and drawdown paths" (no drawdown paths; demo shocks). Fix: status-true hints.
S. Not gated. NOTE: `SiteNav.tsx` is in open PR #254.

### RP-5 · VaR backtest passes when it never ran; Kupiec cannot reject when every day breaches · HIGH if wired · LATENT
- `backtestVaR(series300, 0.99, lookback=20)`: every window has n<30 → `computeVaR` null → loop `continue`s
  (`var.ts:202`) but `total = testPeriod` (`:207`) counts all 280 days → `{breaches:0, total:280,
  heuristicPass:true, reject:false}` from a test that computed no VaR. Too-short series likewise (`:189-196`):
  100 obs vs lookback 252 → `heuristicPass: true`.
- Degenerate guard at `:275` returns `lr:0, reject:false` for x = N: `kupiecPOFTest(1000,1000,0.99)` correct LR
  9210.3, code returns 0. x = 0 also returns no-reject (correct LR −2N·ln(1−p): 5.025 at N=250, 20.1 at N=1000 —
  both reject).
- Tests pin the defects: `__tests__/portfolio/var.test.ts:143-146` (degenerate non-rejections), `:171-176`
  (`heuristicPass: true` on too-short series).
- Power at N=250, 99%: code non-rejection region {0..6} (correct {1..6}); P(reject) = 0.014 / 0.085 / 0.236 / 0.625
  at true breach rates 1% / 1.5% / 2% / 3%. A one-year "pass" cannot tell a 1% model from a 2% model.
- `heuristicPass` 3× rule (`:210`) has no error control.
- Fix: count only evaluated days, `{testable:false}` when 0; LR with the 0·ln0 = 0 convention for x ∈ {0, N}
  (Kupiec 1995; Jorion 2007 ch. 6); report the non-rejection region or power; Christoffersen (1998) independence
  test; drop `heuristicPass` or null it when untestable. S. Not gated.

### RP-6 · 99% VaR is a single observation on short histories; ES then equals VaR · MEDIUM · LATENT
`var.ts:69` gates both levels at n ≥ 30. For n < 100, `varIdx = floor(0.01n) = 0` → 99% VaR is the single worst
day and CVaR == VaR (n = 30, 60, 99 → 1 tail obs; n = 252 → 3). The repo already decided this is too few (F1.20,
`portfolioBacktest.ts:644-657`) but the SSOT did not adopt it. 10-day VaR/ES = 1-day × √10 (`:78,85`) assumes iid,
undisclosed. `Math.max(0, …)` (`:117-119`) reports a gain quantile as 0% VaR. `floor(αn)` is one order statistic less
conservative than Hull's convention when αn is an integer. Fix: named per-level minimums = the F1.20 gates (null
below); expose `tailObservations` and `horizonScaling: 'sqrt-time-iid'`; POT/GPD for short-sample tails
(McNeil & Frey 2000); lead with ES (Acerbi & Tasche 2002). S–M. Not gated.

### RP-7 · Diversification ratio, HHI and correlation matrix misalign data, skip normalisation, map unknown → uncorrelated · MEDIUM · LATENT
- DR: B = 2A over the same last 60 days (true DR 1) → code returns 2.11 with zero warnings: numerator vols use
  `slice(-lookback)` (`diversification.ts:191`), denominator the full max length (`:217-220`), and the shorter series is
  FRONT-aligned (`:234-237`) contrary to its "align tails" comment. Equal lengths → 1.0000 (confirms cause).
- HHI not normalised: `{a:.25, b:.25}` → effectiveN 8 for a 2-asset book, normalizedHHI −0.75, "diversified"
  (`:102-113`); shorts silently dropped (`:102`); empty book → "concentrated", effectiveN 1 (`:103`).
- `pearsonCorr` adapter maps null → 0 (`:27`), contradicting `lib/quant/correlation.ts:56-63`'s fail-closed
  doctrine. `pearsonCorrelation` guards only exact `varA <= 0` (`correlation.ts:47`): a constant non-zero series
  returns ρ = −4.1e-17 → below the 0.20 gate → unshrunk Kelly in `correlationAdjustedKelly` (`:144`) on the backtest
  path. All-zero returns are caught.
- Matrix: per-pair tail windows, no minimum overlap (n ≥ 2), not guaranteed PSD, no shrinkage, no condition number.
- Fix: inner-join on dates, one window; DR = wᵀσ / √(wᵀΣw) on one Σ (Choueifaty & Coignard 2008); normalise or
  refuse when |Σw−1| > tol; report gross/net for shorts; null unmeasurable cells; relative variance tolerance;
  Ledoit–Wolf (2004) shrinkage, minimum overlap, condition number and effective rank. M. Not gated
  (`correlation.ts` change requires `npm run benchmark`).

### RP-8 · `stressTest` returns a confident 0% loss when it has no data; aligns days by position · MEDIUM · LATENT
Data starts 2021-08-18, so GFC, COVID, dot-com and 2018 return 0.00% / loss 0 / maxDD 0.00% with only a warning
string (4 of 5 scenarios uncomputable); pinned by `__tests__/portfolio/stressTest.test.ts:95-104`. Positional
join `weights[t] * (rets[i] ?? 0)` (`:157`): dropping one XOM day (2022-03-08) moves rateShock2022 maxDD
15.208% → 15.071% with zero warnings. Missing tickers keep their weight at 0 return (treated as cash) while the
warning says "excluded" (`:136-142`). Reference `spyDrawdown` values (`:34-66`) hand-typed. Fix:
`status:'NOT_COMPUTABLE'` + null return below a named coverage threshold; date join; correct warning; measure or
drop the reference. S–M. Not gated.

### RP-9 · `riskFreeRate` caches its fallback constant as if FRED supplied it · LOW–MEDIUM · LIVE (options chain)
`lib/quant/riskFreeRate.ts:126-128` `annual = fromFred ?? route.fallback` cached 24h with `fetchedAt`;
`getRiskFreeRateSync` returns the fallback silently when cold (`:109`) — 0.0525 options / 0.045 backtest
(`lib/quant/constants.ts:60,78`); bare-number return hides the source; `:78` `val > 0` rejects a genuine 0.00%.
Fix: return `{rate, source:'FRED'|'FALLBACK', asOf}`; don't cache the fallback as fresh. S. Routed to the
options/backtest owners.

### Folded (latent)
`tailRiskAlerts.ts:22,30` thresholds lack provenance, vega threshold absolute −$500k not NAV-scaled, skew test has
no n, null rate unmeasured, both alerts always fire on the demo inputs (adjacent to Q-150). `tracker.ts:272-279`
keeps the previous price silently on a missing quote, no price timestamp, money in float. `factorAttribution.ts:
69-73,83-84` failed/short fit returns loadings 0 and alpha 0 (indistinguishable from measured zero); dropped
collinear columns reported as 0.

## 2. Sound
Parametric VaR drift scaling z·σ·√T − μ·T (`var.ts:112`); A&S 26.2.23 probit (error < 4.5e-4). Kupiec LR for
0 < x < N with df 1 and χ²₁ critical values 2.7055 / 3.8415 / 6.6349. `maxCorrelationVsPeers` fails closed;
`correlationAdjustedKelly` maps null → 0, continuous at the gate, signed ρ (docstring `:130` still says "absolute").
`kelly.ts` non-finite guard and 0 floor; UI is a calculator on user hypotheticals (`TechnicalsTab.tsx:241-289`);
no citation (Kelly 1956; Thorp 2006). `stressTest` warns when weights ≠ 1 (`:115-121`). `/portfolio/factor-attribution`
refuses correctly. `greeks.ts` documented pre-weighted sum.

## 3. Proposed packages (disjoint)
- **WP-A live risk surfaces** (owner-gated): `app/risk/scenarios/page.tsx`, `lib/scenarios/engine.ts`,
  `__tests__/scenarios/engine.test.ts`, `app/portfolio/page.tsx`, `components/SiteNav.tsx`, tests. Do not touch
  `__tests__/components/TailRiskBanner.test.tsx` (Q-150; its `:29` asserts banner wording matches `/risk/scenarios`).
  Acceptance: short-only book `portfolioPnlPct === null`; every `CANNED_SCENARIOS[i].source` defined; dollar delta
  per underlying `{SPY: 50000, AAPL: 10000}` and no per-scenario greeks (rewrite `engine.test.ts:18`); rendered
  markup either "Not available" with no P&L, or "ILLUSTRATIVE" + source cell + no Δ/Vega header; PortfolioPage on
  the committed JSON contains neither "Run npm run portfolio:backtest" nor "Best config", and names a reason on
  schema mismatch; SiteNav hints match agreed status text.
- **WP-B VaR fail-closed**: `lib/portfolio/var.ts`, `__tests__/portfolio/var.test.ts` (keep `marginalVaR`'s
  signature). Acceptance: `kupiecPOFTest(1000,1000,0.99).reject === true`; `kupiecPOFTest(0,250,0.99).lr ≈ 5.025`,
  reject; `kupiecPOFTest(0,0,0.99)` untestable; `backtestVaR(seeded300,0.99,20)` untestable with 0 evaluated days;
  `backtestVaR(seeded100,0.99,252)` not a pass; `computeVaR(seeded60,0.99)` null (or flagged with
  `tailObservations === 1`), named gates 100 / 250; horizon > 1 carries `horizonScaling:'sqrt-time-iid'`; rewrite
  `var.test.ts:143-146` and `:171-176`.
- **WP-C diversification + stress**: `lib/portfolio/diversification.ts`, `lib/portfolio/stressTest.ts`, their tests,
  `__tests__/quant/untestedExports.q074.test.ts` (builds a `StressTestResult` literal at `:313`). Acceptance: DR of
  `{A: base200, B: 2·base.slice(-60)}` ≈ 1 (±1e-9) or null with reason; `herfindahlIndex({a:.25,b:.25}).effectiveN
  === 2` or a refusal; `herfindahlIndex({})` not "concentrated"; degenerate pair → null cell; all-missing stress →
  `NOT_COMPUTABLE` + null (rewrite `stressTest.test.ts:95-104`); dropping one day either leaves the date-joined
  result unchanged or warns.

## 4. Owner questions
1. `/risk/scenarios` (and the `/portfolio` strategy card): refuse or label?
2. Stress shock source: held data starts 2021-08-18 (only 2022 replayable); GFC/COVID/dot-com/2018 need a licensed
   long-history index series (new I8 vendor row). Label as hypothetical until then?
3. "Half-Kelly fraction: X% of bankroll" (`TechnicalsTab.tsx:286-289`) — inside the Q-083 line?
4. Any plan to accept user positions? If so every LATENT finding becomes LIVE and stress P&L on a user's book is Q-083.
