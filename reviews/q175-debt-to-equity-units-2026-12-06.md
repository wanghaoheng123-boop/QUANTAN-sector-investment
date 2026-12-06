# Q-175 — debt/equity is a ratio from the payload boundary on (2026-12-06)

**Kind:** migration note. It changes one payload field's unit, the Research Score's quality pillar for almost every
company with debt, and one Summary tile. Nothing in any signal or backtest reads fundamentals (design invariant I4's
affirmative negative: fundamentals are UI-only), so the benchmark and every backtest number are unchanged.

## What was wrong

`yahoo-finance2` `financialData.debtToEquity` is total debt / total equity × 100, a **percent**. The Q-162 red-team read
it on production `/api/fundamentals` (ledger `Q162-R1`): AAPL 84.286, INTC 38.108, RIVN 94.981, LCID 456.695. As ratios
those would be 38×–457×.

`buildFundamentalsPayload` passed the value through raw. `qualityScore` (`lib/quant/researchScore.ts`) compares it with
ratio thresholds, below 0.5 for "low leverage" (+10) and above 2 for "high debt/equity" (−15). So any company with a debt
ratio above 0.02× took the −15 penalty. The source row says an INTC-like input scored quality 10 instead of 35, with a
total of 28.99 instead of 35.24 (Q-162 red-team arithmetic; not re-measured here). The Summary tile rendered `55.00` for
a 0.55× balance sheet.

A negative value means negative book equity. It was read as below 0.5 and scored **low leverage (+10)**.

## What changed

| Where | Before | After |
|---|---|---|
| `lib/quant/buildFundamentalsPayload.ts` | `debtToEquity: num(financialData?.debtToEquity)` | `debtToEquityRatioFromYahoo(...)`: divides by `YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE = 100`, once, at the boundary |
| `qualityScore` | negative D/E scored +10 "low leverage" | no leverage adjustment; the detail says "debt/equity not meaningful (negative book equity)" |
| `qualityScore`, D/E the only input | a negative D/E alone made the pillar observed at 50 | the pillar is `missing` (no imputed 50) and says why |
| Summary "Debt/Eq" tile | `55.00` | `0.55x`; a negative value shows `— (neg. equity)` |

The rubric thresholds (0.5×, 2×) are **unchanged**. Their meaning as ratios was always the intent; only the input unit
was wrong.

## Goldens that moved (`__tests__/quant/buildFundamentalsPayload.test.ts`, RICH fixture)

| Field | Before | After | Why |
|---|---|---|---|
| `health.debtToEquity` | 55 | 0.55 | unit |
| quality pillar | 65 | 80 | 50 + 20 (ROE) + 10 (margin), with no −15 at 0.55× |
| `researchScore.total` | 55.91357202 | 59.66357202 | +15 × 25% (quality weight; every pillar observed) = +3.75 |

## Not decided here

- **Leverage-driven ROE.** A thin equity base inflates ROE, so "strong ROE" and "high debt/equity" are not independent.
  The rubric scores them additively. This is a `credit-analyst` question and is left open (backlog `Q-175` notes).
- **User-facing score change.** The Research Score shown to users rises for most companies with moderate debt. Any
  user-visible grade routes through `Q-083` (MAS/FAA) before it ships; this package does not change that gate.
