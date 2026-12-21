# Q-180 — the backtest signal's causal indicators, computed once per series (2026-12-22)

**Kind:** performance refactor with a no-change proof. No calculation changes. Branch `perf/q180-causal-indicators-once`,
stacked on PR #269 (which contains #266).

## What changed

At every bar, the production signal resolver recomputed RSI(14), ADX(14), the 200-SMA, the 200-SMA slope and the
near-SMA rule from the whole history so far. `precomputeSignalSeries` (`lib/backtest/signalSeries.ts`) now builds
those series once per instrument. `backtestInstrument` passes the series to `resolveBacktestSignal` at every bar.
Each array value at index i is computed by the same functions, on the same operands, in the same order as the per-bar
code on `history.slice(0, i + 1)`.

The research "enhanced" path is unchanged. It recomputes per bar because its weekly and monthly bars are not
prefix-stable.

`backtestInstrumentReference` keeps the per-bar mode, for tests only.

## Evidence that no number moved

| Check | Scope | Result | By |
|---|---|---|---|
| Engine result, base commit `29b263a` vs this branch, `strictJson` sha256 | all 56 fixtures, full length, production flag | identical (242 trades) | red-team, separate process on an extracted copy of the base `lib/` |
| Same | all 56 fixtures, full length, enhanced flag | identical (57 trades) | red-team |
| Whole signal object at every bar, base vs branch, with and without the series | 74,881 bars from bar 0 | 0 mismatches | red-team; also implementer (one-time script) |
| Prefix identity of every precomputed array | 299,524 values | 0 mismatches | implementer (one-time script) |
| In-suite: reference mode vs product engine | 56 fixtures full length (production), trailing 320 bars (enhanced) | identical | `q180-engineEquality.test.ts` |
| In-suite: per-bar signal equality | first 600 bars per fixture + 7 synthetic edge series | identical | `q180-signalSeries.test.ts` |
| Causality | each array and the resolver output; bars after a cut perturbed (noise, ×10, ×0.1, NaN) | values at ≤ cut bit-identical; a later value must change | `q180-causalIndicators.test.ts`, `q180-signalSeries.test.ts` |
| `npm run benchmark` | — | identical apart from `timestamp` | implementer. **Not evidence for the new path**: `benchmarkLabel` calls the resolver without a series |

**What the in-suite equality cannot see (red-team R8).** The reference mode is the per-bar mode at HEAD, not the base
commit's code. It calls helpers this change rewrote to delegate (`priceWasNearSmaRecently`, `detectRegime`,
`sma200Slope`), so a defect in a shared helper would move both sides alike. The base-commit rows above are what close
that gap. They were run once; no golden output is committed, because the fixtures are refreshed weekly.

**What fixture-based tests cannot see (red-team R10).** Every fixture close is a float32 value. A rolling 200-SMA and a
freshly summed one therefore agree on every fixture bar, and a summation-order change passes every fixture-based test.
Only the full-precision synthetic series in `q180-causalIndicators.test.ts` detect it.

## Speed

Local, production flag, `backtestInstrument` compute only:

| | before | after |
|---|---|---|
| AAPL 325 / 650 / 1,300 bars | 4.4 / 19.8 / 66 ms | 0.7 / 2.3 / 5.9 ms |
| 56 instruments | 3.85–3.97 s | 0.30–0.36 s |

**Acceptance criterion 4 is NOT met.** The criterion was that 1,300 bars take within about 2.2× of 650. Measured: 2.56×
(implementer) and 2.69× (red-team). Two causes:

- **The criterion was unreachable as written.** With a 200-bar warm-up, the number of signal bars itself grows
  (1300 − 201) / (650 − 201) = **2.45×**, so even a perfectly linear engine scores 2.45×.
- **The rest is real and still quadratic.** The engine still makes three per-bar prefix copies (`slice(0, i + 1)`,
  `core.ts`). Their cost is flat per signal bar up to about 5,000 bars and dominates beyond about 10,000 (10,400 →
  20,800 bars costs 5.6×). Removing them means passing full arrays plus an end index to the resolver. That changes the
  interface six existing engine tests script against, so it is left to backlog `Q-184`.

## Mutation testing (red-team R1, R5)

The weekly Stryker shard `quant-indicators` makes an initial test run, and that run had no explicit time limit, so it
inherited Stryker's 5-minute default. It took 4m24s–4m55s on the four weekly runs from 2026-11-29 to 2026-12-20,
before any Q-180 test existed. The Q-180 tests add about 9 s uninstrumented.

- `stryker.conf.mjs` now sets `dryRunTimeoutMinutes: 15`.
- Stryker uses `vitest.stryker.config.ts`, which leaves out `q180-engineEquality.test.ts`. That test is quadratic,
  and it compares two paths that share the mutated functions, so it cannot kill those mutants.
- The effect on the next weekly run is **unverified** until that run happens.

## Other findings this package records (not fixed here)

- **Q180-R4, latent.** `seriesBarIndex` checks the history's length and its first and last closes, not the interior
  bars. So a series built from a different history with the same endpoints is accepted: AAPL at bar 400 with bars
  250–399 restated gave a deviation of 1.71% instead of 7.80%. The engine is the only caller, and it builds the series
  from the arrays it slices. The limit is asserted as a passing test.
- **Q180-R7.** `rsiArray` / `rsiLatest` return 100 on a perfectly flat series (no gains, no losses), where most
  conventions give 50 or undefined. The regime signal only reads RSI < 35, so it is unaffected. Other consumers are
  not traced.
- **Implementer note: the test environment runs the research path by default.** vitest sets `NODE_ENV=test`, where
  the enhanced signal is the default. Engine tests that do not set `QUANTAN_USE_ENHANCED_SIGNAL` exercise research
  code, not production.
- **Implementer note: the warehouse can override fixtures.** `loadStockHistory` prefers a SQLite warehouse when one is
  present. With a populated warehouse, every "every committed fixture" test would read warehouse rows, which carry no
  dividends.
- **Implementer note: a possible flake.** `invalidExitPrice.test.ts` compares two runs with `v8.serialize`, which can
  report equal numbers as different (`q180StrictJson.ts`).
