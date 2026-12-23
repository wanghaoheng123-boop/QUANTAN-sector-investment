# Invariants Baseline

**Original capture:** 2026-05-04 (Phase 13 S1 day 0)
**Phase 15 re-baseline:** 2026-05-23 (post PR #16, wave 40-41 merge) — closes Q-014
**Captured-by:** C2 (Algorithm Lead)
**Status:** FROZEN. Any subsequent PR that regresses any line below the 0.5pp / one-tier tolerance requires C1+C2 written approval.

> **Phase 15 amendment (2026-05-23, Q-014):** Test floor raised 279 → **798**; test-file floor 21 → **48**; canonical WR re-measured at **57.05%** (above 56.35% floor); largest-component LOC drift recorded (QuantLabPanel 1649 → **1684**). Historical Phase 13 baseline preserved at §H below for audit continuity.

---

## 1. Algorithm performance (canonical benchmark) — re-measured 2026-05-23

```
$ node scripts/benchmark-signals.mjs
Loading data...
Loaded 56 instruments

=== BENCHMARK RESULTS ===
Instruments: 56
Instruments with trades: 55
Total BUY signals: 1390
Wins: 793 | Losses: 597
Aggregate Win Rate: 57.05%
Avg Win Rate per Instrument: 58.57%
Avg 20d Return per Signal: 1.409%
```

**Floor (legacy, superseded):** **56.35%** aggregate WR from Phase 13 `benchmark-signals.mjs` inline signal. **Do not use for CI after 2026-05-26.**

**Re-freeze trigger:** When Q-004 (FRED RFR) and Q-021 (B&H dividend-aware) land in Phase 15 S2, C2 will re-run benchmark on the post-merge tip and amend §1b. Legacy §1 preserved for audit.

## 1b. SSOT label benchmark — frozen 2026-05-26 (production regime-only)

```
$ npm run benchmark   # scripts/benchmark-signals.ts, QUANTAN_USE_ENHANCED_SIGNAL=0
=== BENCHMARK RESULTS (SSOT) ===
Aggregate Win Rate (gross label): 54.77%
Aggregate Win Rate (net after costs): 53.79%
Expectancy gross/net: 1.3577% / 1.1377%
Round-trip cost: 22 bps (lib/backtest/executionModel.ts)
```

**CI hard floor (net label WR):** **53.29%** (50 bps below frozen 53.79%). **Soft reference (gross):** 54.77% frozen; warn below 54.27%.

**Why re-baselined:** Prior §1 measured a **different** inline `generateSimpleSignal()` (~57%). SSOT now gates `resolveBacktestSignal()` (regime-only) + net costs — honest production path. **No metric gaming** to restore 55%+ without real signal improvement.

> **§1b amendment — D1 gate re-founding (2026-07-11 rethink):** the 2026-07-11 red team
> established the always-buy BASE RATE on this universe/window = **54.02% net** — ABOVE the
> 53.29 floor, so the raw floor alone certifies nothing about selection skill. The **primary CI
> gate became EDGE OVER BASE RATE**: frozen 2026-07-11 at **+2.31pp**, hard floor **+1.81pp**
> (same 50 bps tolerance convention). The raw net/gross WR floors above are retained as
> **secondary regression guards** (they catch code breakage independent of base-rate drift).
> A WARN (not FAIL) prints while the non-overlap Wilson 95% lower bound sits below the base
> rate — expected until the edge becomes statistically significant at effective n; hardening
> that into a failure is a future owner decision. See `reviews/RETHINK-2026-07-11/`.

> **§1b SUPERSESSION — the +1.81pp hard floor no longer exists (`Q-131`, 2026-09-21).**
> `FLOOR_EDGE_PP` was **1.81 from `9ef5352` (2026-07-12) until `89463b9` / #184
> (2026-09-06)**, which lowered it to **0.0** — a floor at the null — and replaced the
> performance bar with two structural gates (`FLOOR_BUY_SIGNALS = 3000`,
> `FLOOR_INSTRUMENTS_WITH_TRADES = 50`). That change was deliberate and is argued in
> `scripts/benchmark-signals.ts` itself: the always-buy null Sharpe on this universe is
> ~0.14, so any floor beneath it cannot detect absent skill, and a floor above it punishes
> compliance as more trials are logged. **The paragraph above went unamended for two weeks
> and asserted a gate the code had stopped performing** — the same defect this document
> exists to prevent, in the file that IS the record of measured floors.
>
> <!-- GATE:FLOOR_EDGE_PP=0.0 --> (machine-checked against the code by
> `__tests__/architecture/edge-gate-floor.test.ts`; change both or neither.)
>
> **The edge has since fallen below the retired 1.81pp floor, and the cause is measured,
> not assumed.** Holding CODE byte-identical and varying only the committed data vintage:
>
> | data vintage | our net WR | always-buy base | edge |
> |---|---|---|---|
> | 2026-07-12 | 56.72% | 54.17% | **+2.55pp** |
> | 2026-08-02 | 56.86% | 54.48% | +2.38pp |
> | 2026-08-16 | 56.78% | 54.87% | +1.91pp |
> | 2026-09-06 | 56.75% | 54.88% | +1.87pp |
> | 2026-09-20 | 56.33% | 54.74% | **+1.59pp** |
>
> So the decline is **data/regime drift, not a code regression** — five runs, one codebase.
> Decomposing the −0.96pp: the base rate rose +0.57pp and our own win rate fell −0.39pp.
> **Both contribute; roughly 60/40.** An earlier draft of `Q-131` claimed the selection had
> *improved* in absolute terms and only the market had moved. That was wrong — it compared a
> frozen document number against a measurement taken on a different data vintage. Held
> constant, our win rate slips slightly too. The flattering half of that claim is withdrawn.
>
> **Incidental, and it corroborates I4:** `nBars` went 58420 → 58420 → **58419** → 59245 →
> 59740. A bar *disappeared* between the 2026-08-02 and 2026-08-16 vintages. The window start
> is supposed to be pinned so bars only accumulate (`benchmark-signals.ts` says so in the
> `FLOOR_BUY_SIGNALS` message); a vendor restatement removing history is exactly what I4
> warns presents as signal drift.
>
> **What is NOT decided here:** whether +1.81pp should be restored as a floor. That is an
> owner call. Reversing `89463b9` needs the same standard of argument that set it, and the
> measurement above says a restored 1.81pp floor would currently FAIL CI on data drift alone.

## 1c. Engine exit timing — T+1 symmetry (2026-05-29)

The walk-forward **engine** (`lib/backtest/engine.ts`, `backtestInstrument`) now
fills its **signal-driven exits at the next bar's open**, symmetric with entries:

- BUY entries already filled at the T+1 open (`nextOpen`). The **SELL-signal** and
  **max-drawdown circuit-breaker** exits previously filled at the **same bar's
  close** (`signalPrice`) — a look-ahead asymmetry, since you cannot transact at a
  close you have only just observed to generate the signal. Both now fill at
  `nextOpen`.
- Intraday **stop-loss** exits are unchanged: a resting stop legitimately fills
  same-bar via `evaluateStopHit` (the level was placed in advance). The final
  forced liquidation also stays at the last close (no future bar exists).
- `ENTRY_SLIPPAGE_BPS` is intentionally **not** mirrored onto the exit price; the
  11 bps/side cost in `closePosition` already carries a slippage component
  (`executionModel.ts`). A separate exit-side price bump is a distinct methodology
  question, deferred.

**This does NOT move the §1b numbers.** §1b is a *label* benchmark
(`scripts/benchmark-signals.ts` → `runInstrumentLabelBenchmark`): win rate = sign
of the fixed 20-day forward return after each BUY, computed directly from prices.
It never calls `backtestInstrument`, so the engine's exit timing is independent of
the label WR — the §1b CI/nightly floors are unaffected by this change. The engine
path instead feeds the backtest **page/API** (`app/api/backtest`),
`walkForward.ts`, and the engine unit tests (all 30 green post-change). Verified:
`npm run benchmark` is byte-identical before/after (54.77% gross / 53.79% net).

**Observation — regime-SELL is rarely reached:** the ATR stop-loss floor (3% min
for stocks), checked *before* the SELL/dd-breaker each bar and measured from
entry, preempts the regime-SELL threshold (`dev < -10%`, i.e. ~10% below the
200SMA) for any FIRST_DIP entry near the SMA. A deterministic single-instrument
fixture that fires the SELL before the stop is therefore impractical — which is
why this change ships without a behavioral pin. The SELL branch may be near-dead
under the current stop floor; worth a separate review (the fix is correct
regardless, and the dd-breaker shares the same exit-fill path).

## 1d. D2/D4 engine exit-policy re-baseline — LABEL-MATCHED exits (2026-07-11)

Both engines' default exit policy is now **time-only at 20 bars** (T+1 open
fill), matching the horizon the published label WR is measured on
(`LABEL_MATCHED_EXIT_CONFIG`, exitRules.ts). The ATR-adaptive stop, the
trailing/break-even stops, the panic exit, the profit-take, and the
falling-knife **SELL exit are retired**; the portfolio-level max-drawdown
circuit breaker and end-of-data close remain. Evidence:
`reviews/RETHINK-2026-07-11/` — R1 acceptance (`experiment:stop-removal`:
per-trade net WR 24.0% → 54.13% without stops), C6 CONFIRMED (SSOT SELL bars
beat the base-rate forward WR in every sample year), R4 no-regression. The
§1c "SELL branch near-dead" observation is now moot (branch removed); the
legacy policy stays available via `exit: DEFAULT_EXIT_CONFIG`.

**Measured on the 56-instrument fixtures (07-05 refresh), before → after:**
- Portfolio engine (`runPortfolioBacktest` defaults): 607 → 312 trades,
  net WR 57.00% → **54.17%**, total return +6.90% → **+8.52%**, maxDD 9.88%.
  (Freed capital redeploys across slots — return AND honesty both improve.)
- Per-instrument engine (`backtestInstrument`, feeds /api/backtest +
  walk-forward): 250 → 339 trades, net WR 24.00% → **54.28%** (the page's
  "net-profitable after costs" copy is finally representative), eq-weight
  total return +2.63% → **+1.23%**. The drop is the flat-0.15-Kelly sizing
  truncating the old wrapper's accidental multi-month trend rides —
  per-deployed-dollar efficiency is unchanged; sizing is the D6 decision
  (calibrated score → real Kelly), deliberately NOT bundled here.

**§1b label floors are unaffected** (label pipeline never calls the engines):
verified `npm run benchmark` byte-identical (57.35 gross / 56.33 net,
edge +2.31pp) after the change.

## 1e. H-DECISION engine hold-horizon re-baseline — 60 bars (2026-07-16)

Both engines' default TIME exit moved **20 → 60 bars**
(`DEFAULT_TIME_EXIT_CONFIG`, exitRules.ts) under a pre-registered D3-style
acceptance test (`npm run experiment:hold-horizon`,
`workspace/optimization-runs/hold-horizon-decision.json`, owner-delegated):
H60 beat the H20 incumbent on **both Sharpe and MAR in 4/4** purged OOS
segments (2023/2024/2025/2026H1), including 2024 — the regime year that
rejected every prior candidate (H60 +3.34% vs H20 −5.61%). H=40
underperformed both (not a monotonic-holding artifact). Corroboration: C7
(rotation walk-forward preferred H=60) and the Q-076 purged grid (H60 = only
positive IS Sharpe; OOS 2025→ +18.58%, WR 60.34%, maxDD 8.11%).

**Measured on the 56-instrument fixtures (07-12 refresh), H20 → H60:**
- Portfolio engine (defaults, full window): 307 → 153 trades, net WR
  55.37% → **62.75%**, total return +8.31% → **+53.47%**, maxDD
  9.87% → **6.87%**, Sharpe −0.634 → **+0.198**.
- Per-instrument engine (feeds /api/backtest): 339 → 226 trades, net WR
  54.28% → **64.60%**, eq-weight total return +1.23% → **+3.32%**.

**The label pipeline keeps its own 20d horizon**: `LABEL_HOLD_DAYS` stays 20,
the published label WR / base rate / D1 edge gate are structurally
unreachable from the engines — verified `scripts/benchmark-results.json`
byte-identical after the change. `LABEL_MATCHED_EXIT_CONFIG` (H=20) remains
exported for research runs needing engine↔label horizon parity. Note the
engine WR (64.60%) is now measured on a LONGER horizon than the published
label WR (56.33%) — they are different quantities and must not be compared
directly.

## 2. Portfolio backtest — captured 2026-05-23 (Q-002 closed)

```
$ npm run portfolio:backtest
File: scripts/portfolio-backtest-results.json
Version: v1.0-phase8-loop3
Elapsed: 124.9s
Instruments: 56
Best config: hold25_pt10_trail6_panic4 (ranked by risk-adjusted Sharpe)
  Win rate:     54.66%  (236 trades)
  Max drawdown: 14.24%
  Sharpe:       -1.0655
  Sortino:      -1.3642
```

**Reader:** metrics live at `ranking[0].metrics` (best config) or `bestConfig.label` + matching `ranking[]` row. Win rate is stored as percent (55.3 = 55.3%); max drawdown as percent (19.66 = 19.66%).

Targets per plan: WR ≥ 60%, max DD ≤ 12%. **Current baseline misses both targets** — Loop 3 optimization deferred to Phase 8 execution; baseline is frozen for regression tracking only.

### 2b. Portfolio-sim re-baseline — C1/C2 (2026-06-02, handover WS2 D2-1/2/7)

**C1 (pre-fix, post-#28+#29 main @ 532f0c4):**

| Metric | Value |
|--------|-------|
| Win rate | 54.66% (236 trades) |
| Max drawdown | 14.24% |
| Sharpe | -1.0655 |
| Best config | hold25_pt10_trail6_panic4 |

**C2 (post-fix `fix/handover-menu-2026-06-02`, D2-1 T+1 entry + D2-2 net pnlPct + D2-7 calendar annualization):**

Command: `npm run portfolio:backtest` (2026-06-02, 121s elapsed)

| Metric | Old | New | Justification |
|--------|-----|-----|---------------|
| Win rate | 54.66% | **48.37%** (184 trades) | D2-1 removes same-bar close look-ahead; D2-2 counts net-of-cost trade WR |
| Max drawdown | 14.24% | **15.20%** | T+1 entry + net accounting |
| Sharpe | -1.0655 | **-0.9422** | Combined execution + cost honesty |
| Profit factor | (prior) | **1.29** | Net pnlPct series |

**Frozen §2 values (superseded by C3 below):** WR **48.37%**, max DD **15.20%**, Sharpe **-0.9422**, best config **hold25_pt10_trail6_panic4**.

**C3 (post-F1 exit symmetry, Wave 12 @ `fix/rectification-wave-12-2026-06-03`, 2026-06-03):**

Command: `npm run portfolio:backtest` (~126s). See `reviews/ALGORITHM-RECTIFICATION-2026-06-03.md`.

| Metric | C2 | C3 | Justification |
|--------|-----|-----|---------------|
| Win rate | 48.37% | **49.46%** (+1.09pp) | F1: signal/panic/time/max-DD exits fill at T+1 open, not same-bar close |
| Max drawdown | 15.20% | **15.84%** | Exit timing honesty |
| Sharpe | -0.9422 | **-1.013** | Combined with C2 entry/cost model |
| Profit factor | 1.29 | **1.24** | Net pnlPct series |

**Frozen §2b values (regression tracking):** WR **49.46%**, max DD **15.84%**, Sharpe **-1.013**, best config **hold25_pt10_trail6_panic4**.

References: WS2.md D2-1 (engine FIX-C2 T+1), D2-2 (net round-trip costs), D2-7 (`tradingDaysPerYear` 365 when BTC in universe); F1 rectification `reviews/ALGORITHM-RECTIFICATION-2026-06-03.md`.

## 3. Test inventory — re-measured 2026-06-03 (Wave 12 rectification)

```
Test files: 85 (was 48 on 2026-05-23; 21 in Phase 13 S1)
Total test cases: 1017 (was 816 on 2026-05-23; 279 in Phase 13 S1)
```

**Floor:** test count never drops below **1017**. Test-file count never drops below **85**. Coverage by module captured per-sprint by R8 in `reviews/R8-testing.md`.

**Coverage scope (vitest.config.ts):** currently includes `lib/quant`, `lib/backtest`, `lib/qa`, `lib/options`. Phase 15 Q-022 expands to `lib/api`, `lib/data`, `lib/portfolio`, `lib/optimize`, `lib/ml`, `hooks`.

**Worktree path workaround:** Phase 13 S1 noted vitest's `_setServer` chokes on URL-encoded paths from the worktree. Phase 15 verifies vitest runs cleanly from the worktree at `.claude/worktrees/competent-wu-a84629` — issue likely resolved by a vitest upgrade (currently `^4.1.4`).

## 4. Code-quality baseline — 2026-05-23

| Metric | Phase 13 (2026-05-04) | Phase 15 (2026-05-23) | Floor |
|--------|----------------------|------------------------|-------|
| TODO/FIXME/HACK in `lib/`+`app/`+`components/` | 0 | 2 (intentional, in `constants.ts` re. FRED) | ≤ 2 |
| Silent `.catch(() => {})` | 4 | **0** (Q-012 closed via wave 35) | 0 |
| `Math.random` in `lib/` | 0 | 1 (`reliability.ts` retry-jitter, intentional) | 1 (documented) |
| Largest component LOC | 1649 (`QuantLabPanel.tsx`) | **1684** (`QuantLabPanel.tsx`) | S3 target ≤ 500 |
| Largest lib LOC | 691 (`signals.ts`) | **807** (`engine.ts`) | S3 target ≤ 600 |
| Largest page LOC | n/a | 887 (`app/backtest/page.tsx`) | S3 target ≤ 200 (page) |
| `any` casts in `lib`+`app`+`components` | n/a | 5 files / ~7 sites (all documented) | ≤ 5 (no new without reviewer ack) |
| Circular imports (madge) | 0 | 0 | 0 |

> **Note on growth:** QuantLabPanel.tsx grew from 1649 → 1684 (+35 LOC) between Phase 13 and Phase 15. `engine.ts` grew from 691 → 807 (+116 LOC) and overtook `signals.ts` as the largest lib file. Both decompositions are Phase 15 S3 work (Q-008 QuantLab, P15-NEW-10 engine.ts walkForward extract).

## 5. External invariants (cannot regress in any sprint)

- yahoo-finance2 stays primary feed; Polygon migration via Q-048-NEW gated on legal opinion.
- All macro/sector gates fail closed on missing/insufficient/non-finite data.
- No secrets in code or error responses; all keys via env vars.
- Single canonical `ema`/`rsi`/`macd` from `lib/quant/indicators.ts`. Duplicate `ema` in `technicals.ts` deleted Phase 10 (`7fc76ff`); duplicate `rsi`/`sharpeRatio` in `technicals.ts` migration is Phase 15 Q-032.
- `next.config.js` `remotePatterns` is an EXPLICIT allowlist (no `**` wildcard) — Phase 15 Q-029 closed 2026-05-23.

## 6. Reproducibility check

```bash
npm run benchmark > /tmp/run1
npm run benchmark > /tmp/run2
diff /tmp/run1 /tmp/run2     # must be identical, modulo timestamps
# (benchmark-signals.mjs is a thin wrapper to benchmark-signals.ts)
```

Verified deterministic at Phase 13 S1 and Phase 14 closure (PR #16). Phase 15 reruns this at each sprint exit.

## 7. Security baseline — 2026-05-23

| Item | Status | Notes |
|------|--------|-------|
| Auth control-char regex (F7.9 / Q-039-NEW) | ✅ Correct | `/[\x00-\x1f\x7f]/` — verified via `od -c` + live JS eval 2026-05-23. False-positive flagged P0 withdrawn. |
| `remotePatterns` allowlist (R7-C-4 / Q-029) | ✅ Restricted | 7 explicit hosts; no `**` wildcard. Closed 2026-05-23. |
| CSP enforcing (R7-H-4 / Q-040-NEW) | ❌ Open | Still `Content-Security-Policy-Report-Only`; allows `unsafe-inline`/`unsafe-eval`. Phase 15 S1. |
| Distributed rate-limit (F4.3 / Q-005) | ❌ Open | Per-process Map; Vercel KV migration in S2. |
| `sanitizeError` in `lib/api/reliability.ts` (F7.2 / Q-023) | ❌ Open | Last holdout. Phase 15 S1. |
| Ticker validation (F7.3 / Q-015) | 🟡 Partial | `normalizeTicker` exists + applied; fuzz test absent. Phase 15 S1. |
| CSRF on POST (F7.4 / Q-036) | ❌ Open | Phase 15 S4. |
| Bloomberg timing-safe compare (F7.5 / Q-037) | ❌ Open | Phase 15 S4. |

---

## §H. Historical Phase 13 baseline (preserved for audit)

> Original entries below — superseded by §§1–7 above as of 2026-05-23. Kept verbatim for traceability of how the floors evolved.

### H.1 Algorithm performance (Phase 13 S1 baseline)

```
Total BUY signals: 1393
Wins: 785 | Losses: 608
Aggregate Win Rate:        56.35%
Avg Win Rate per Instrument: 58.97%
Avg 20d Return per Signal:   1.2541%
```

### H.3 Test inventory (Phase 13 S1 baseline)

```
Total test cases: 279
Test files:        21
```

### H.4 Code-quality (Phase 13 S1 baseline)

| Metric | Current |
|--------|---------|
| Silent `.catch(() => {})` | 4 |
| Largest component LOC | 1649 (`QuantLabPanel.tsx`) |
| Largest lib LOC | 691 (`signals.ts`) |

---

**Sign-off:**
- **Phase 13 S1 (2026-05-04):** C2 (Algorithm Lead) — frozen.
- **Phase 15 re-baseline (2026-05-23):** Pending C2 sign-off — Q-014 closure. Numbers re-measured from `scripts/benchmark-signals.mjs` (commit `7321b54`) and `vitest run`.

Any change to floors requires written C1+C2 approval and a dated amendment block.

## 1f. Q-167 stage 1 — per-instrument engine aggregate combined by DATE (2026-12-03, appended; amended 2026-12-05 after red-team)

**No floor changes.** §1b is byte-identical: `npm run benchmark` console output and
`scripts/benchmark-results.json` (timestamp stripped) diffed empty, before (`fd803af`)
vs after (`bffb4f3`, and again after the red-team fixes, which also moved the
benchmark's block-axis code into `lib/quant/effectiveSampleSize.ts`). This section
exists because the §1d/§1e lines "Per-instrument engine (feeds /api/backtest) …
eq-weight total return" are produced by `aggregatePortfolio`
(`lib/backtest/engine.ts`), whose definition changed:

- members are combined on the DATES of their equity marks (date intersection, no
  forward fill), not by array position from the end — that misaligned the members
  still holding at the end by one session, and shifted a stale member's whole curve;
- every curve's last mark is the final bar (a flat member's cash is marked there), and
  `bnhCurve[k]` is priced at the close of the date it carries. The dated window runs
  seed date → final bar for the strategy's equity; the buy-and-hold comparator starts at
  the first common date that is no member's seed — the first signal-bar close, the rule
  core.ts (Q110-Q1) applies per instrument — so when members share a window, `bnhAvg`
  equals the mean of their per-instrument `bnhReturn` (tested);
- with at least 3 dated members, a member whose last bar is more than
  `STALE_MEMBER_MAX_SESSIONS` (3) sessions behind the upper-median last bar — sessions
  counted on the regular-weekday members' dates — is excluded from every portfolio
  figure and named in `excludedMembers`; with fewer, staleness is not assessed and
  `staleness.assessed` says so;
- annualisation is elapsed calendar days / 365.25; Sharpe/Sortino periodicity is the
  observed return intervals per elapsed year (formula unchanged; Q-143 not applied);
- curve-derived figures are `null` with `portfolioUnavailableReason` when the combine
  cannot run (were 0); `winRate` is `null`, not 0, with no closed trades.

The §1d/§1e figures are historical measurements on older fixtures and are left as
recorded. Measured on the committed fixtures at `fd803af` (regime-only path,
`QUANTAN_USE_ENHANCED_SIGNAL=0`, `/api/backtest` portfolio block). The middle column
is the first version of this package (`bffb4f3`); the red-team rounds moved it.

| field | before (fd803af) | bffb4f3 | after (red-team fixes + R7) |
|---|---|---|---|
| totalInstruments | 55 | 54 | 54 (CAT excluded: last bar 2026-10-09, 34 sessions behind 2026-11-27) |
| totalTrades | 242 | 238 | 238 |
| winRate | 61.570% | 61.345% | 61.345% (146/238) |
| profitFactor | 2.5355 | 2.5230 | 2.5230 |
| avgTradeReturn | 5.2389% | 5.2003% | 5.2003% |
| avgReturn (portfolio total return) | 3.6148% | 3.5536% | 3.6561% |
| avgAnnReturn | 0.8221% | 0.7817% | 0.8029% |
| bnhAvg | 125.84% | 105.11% | 108.07% |
| alpha | −122.23pp | −101.55pp | −104.41pp |
| sharpeRatio | −7.174 | −5.452 | −5.413 |
| sortinoRatio | −7.478 | −6.348 | −6.315 |
| maxPortfolioDd | 0.6916% | 0.7595% | 0.7595% |
| initialCapital / finalCapital | 5,503,088 / 5,702,013 | 5,400,000 / 5,591,893 | 5,400,000 / 5,597,427 |
| sectorSummary.Industrials | 4.8309% (5 names incl. CAT) | 4.8921% (4 names) | 4.8921% (4 names) |

**Attribution of the B&H comparator and alpha** (125.84% → 108.07%; alpha −122.2pp →
−104.4pp): not a strategy improvement — the comparator moved. The end-aligned window
started at 2022-07-20 for the 33 members flat at the end, 2022-07-21 for the 21 holding
at the end (the one-session offset), and 2022-06-01 for CAT itself, whose 34-mark-short
curve set the window length. Chain, each step measured by date on the same 54 members:
125.84% (end-aligned, with CAT) → 121.51% (dated, from 2022-07-20) → 105.11% (window
starts at the shared seed date; B&H then priced at 2022-06-02's close) → 108.07% (window
ends at the final bar 2026-11-27, not 11-25). An intermediate version priced the seed
mark at its own date and started the comparator there, giving 112.51% — it added the
2022-06-01 → 06-02 move (+1.88% on average), a session the strategy cannot trade
(portfolio equity is $5,400,000 on both dates). The comparator now starts at
2022-06-02, and 108.07% equals the mean per-instrument `bnhReturn` of the same 54
members to 1e-15. The strategy's own return
moved 3.61% → 3.66%. The Sharpe move is the combine itself (EX-4 measured the same
direction at `a63199e`, −7.48 → −5.60) plus the window change; it is not decomposed
further, and the idle-cash hurdle that makes it negative is unchanged (Q-143 is stage 2).

Per-instrument results: `winRate` 0 → null for WELL and BTC (zero closed trades); the 34
curves that end flat gain one final-bar mark, so their `equityCurve` is one longer and the
32 of them with a Sharpe/Sortino move by one appended zero return (max |Δ| 0.0032 /
0.0028); every other per-instrument scalar is unchanged. New fields on the same run:
engine-horizon base rate 58.50% (33,641 / 57,510 complete 61-bar holds); win-rate Wilson
95% iid [55.02%, 67.30%] and adjusted for clustering in 61-trading-bar blocks
[48.33%, 72.92%] at n = 238, 19 blocks, m̄ 14.45, ρ = 0.238 (a proxy: mean pairwise
correlation of daily B&H returns), DEFF 4.20, n_eff = 56.6 (bffb4f3 clustered by calendar
month: 51 clusters, DEFF 2.30, n_eff 103.4, [51.71%, 70.16%] — too narrow); average gross
exposure 3.50% (max 8.26%; some position open on 98.0% of dated marks; per-instrument
time in market 22.8%); window 2022-06-01 → 2026-11-27 (B&H from 2022-06-02), 1,640 days,
4.490 years, 251.0 periods/year; `portfolioWindow` reports that window, the newest last
bar and which member(s) set the window end, and the strip renders it. These move with
the weekly data refresh.
