# Decision: do not rewrite QUANTAN in Rust; fix the backtest's algorithmic cost first (2026-12-05)

**Asked by the owner:** "Consider using Rust for the whole coding structure to improve the accuracy and efficiency."

**Decision (coordinator, recorded for owner review):** no whole-codebase rewrite. Fix the measured
algorithmic cost in the backtest engine in TypeScript (Q-180), proven byte-identical. Revisit Rust (as a
WebAssembly kernel, not a rewrite) only if, after Q-180, profiling still shows CPU-bound time that matters.

## Accuracy
A language does not change numeric results: TypeScript numbers and Rust `f64` are the same IEEE-754
double. The accuracy problems this program found — imputed values, a win rate judged against the wrong
null, a Sharpe measured against idle cash, an options expiry clock off by 16 hours, risk tests that pass
without running — are errors of method and presentation. They were found and are being fixed by tests,
adversarial review and design invariants I1–I8, all of which a rewrite would have to rebuild from zero:
~38k lines of app code, ~2,840 tests, mutation-hardened suites and the architecture guards.

## Efficiency — measured, 2026-12-05 (local, committed fixtures, 56 instruments)
| Stage | Production signal path | Research "enhanced" path (dev/test only) |
|---|---|---|
| Load fixtures | 43–95 ms | 95 ms |
| Backtest compute | **3.7 s** (63 ms / instrument) | 28–37 s (≈450 ms / instrument) |
| Aggregate + serialise | < 10 ms | < 10 ms |

Scaling on one instrument (AAPL, production path): 325 bars → 9 ms, 650 → 22 ms, 1,300 → 68 ms —
super-linear. Cause: at every bar `lib/backtest/core.ts:477-478, 529` slices the whole history so far
(`slice(0, i + 1)`) and the signal recomputes its indicators from scratch, so cost grows roughly with the
square of the history length. Production `/api/backtest` measured 14.3 s on a cache miss (2026-11-19).

A Rust/WASM port would shrink the constant but keep the quadratic shape, and would add a second
toolchain to a Next.js-on-Vercel build. Computing the causal indicators once per series (each value at
bar i still uses only bars ≤ i) removes the quadratic term in the existing language, with an equality test
against the current engine as the proof that nothing moved.

## What would change this decision
After Q-180, if a profiled kernel still dominates request latency (for example a future intraday or
options-surface computation), port that kernel alone to Rust compiled to WebAssembly behind the same
TypeScript interface, with golden-output equality tests. Owner may override this recommendation.
