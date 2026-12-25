# Q-175 — debt/equity is a ratio from the payload boundary on (2026-12-06, revised after red-team 2026-12-22)

**Kind:** migration note. It changes one payload field's unit, adds a reconciliation and a reason field, changes the
Research Score's quality pillar for almost every company with debt, and changes one Summary tile. Nothing in any
signal or backtest reads fundamentals today: `researchScore` is imported only by `buildFundamentalsPayload`, which only
the fundamentals route imports (checked by search). The I4 tripwire does not prove this, because it identifies
fundamentals modules by filename and cannot see `researchScore.ts` (ledger `Q175-R11`). The benchmark and every
backtest number are unchanged.

## What was wrong

`yahoo-finance2` `financialData.debtToEquity` is total debt / total equity × 100, a **percent**. The evidence is the
production `/api/fundamentals` values the Q-162 red-team read for four large issuers, which ranged from about 38 to 457
(backlog `Q-175` `notes_2026_11_29` and ledger `Q162-R1`, both on the records PR #258, not on this branch). As ratios
those would be 38×–457×. The library's type declares only `debtToEquity?: number`, with no unit.

`buildFundamentalsPayload` passed the value through raw. `qualityScore` (`lib/quant/researchScore.ts`) compares it with
ratio thresholds: below 0.5 is "low leverage" (+10), above 2 is "high debt/equity" (−15). So any company with a debt
ratio above 0.02× took the −15 penalty. The Summary tile rendered `55.00` for a 0.55× balance sheet.

A negative value means negative book equity. It was read as below 0.5 and scored **low leverage (+10)**. On its own it
made the quality pillar observed at **60** with "low leverage". ROE on negative equity has its sign inverted, and it
was scored anyway.

## What changed

| Where | Before | After |
|---|---|---|
| `buildFundamentalsPayload` | `debtToEquity: num(financialData?.debtToEquity)` | `reconcileDebtToEquity(...)`: divides by `YAHOO_DEBT_TO_EQUITY_PERCENT_SCALE = 100`, then checks the result against total debt / (book value per share × shares) when all three exist |
| Unit check (new) | none | agree within `DE_UNIT_AGREEMENT_MAX_FACTOR = 10` (the geometric midpoint of agreement and a 100× unit error) and with the same sign; otherwise `debtToEquity` is null and the new `debtToEquityUnavailableReason` says why. Without the three inputs, the percent convention applies unchecked |
| `qualityScore`, negative D/E | +10 "low leverage" | no leverage adjustment: "debt/equity not meaningful (negative book equity)" |
| `qualityScore`, ROE with negative D/E | scored (sign inverted) | not scored: "ROE not meaningful (negative book equity)" |
| `qualityScore`, only not-meaningful inputs | observed at 60 | `not_meaningful`, no score, as the value pillar treats a negative P/E |
| `qualityScore`, a rejected D/E | (did not exist) | "debt/equity failed the unit check (not used)", never "not reported" |
| Summary "Debt/Eq" tile | `55.00` | `0.550x` (three decimals, so values either side of 0.5× and 2× differ); `— (neg. book equity)`; `— (unit check failed)`; `<0.001x` for a trace |

The rubric thresholds (0.5×, 2×) are **unchanged**. They were always meant as ratios; only the input unit was wrong.

## How much the score moves

Every row compares Yahoo's raw value read as a ratio (before) with the same value divided by 100 (after).

| Debt/equity (ratio) | Quality pillar | Total, every pillar observed |
|---|---|---|
| below 0.005× | unchanged (+10 before and after) | unchanged |
| 0.005×–0.02× | +10 (0 → +10) | +2.5 |
| 0.02×–0.5× | **+25** (−15 → +10) | **+6.25** |
| 0.5×–2× | +15 (−15 → 0) | +3.75 |
| above 2× | unchanged (−15) | unchanged |
| negative | −10 (+10 → 0) | −2.5, plus the ROE change, which depends on ROE's sign |
| negative, with no profit margin | pillar dropped (`not_meaningful`) | the total is renormalised over the remaining pillars |

The total is renormalised over observed pillar weights. When pillars are missing, the same pillar change moves the
total by more than the 25% column shows. Low-debt companies move most, not moderate-debt ones.

## Goldens that moved (`__tests__/quant/buildFundamentalsPayload.test.ts`, RICH fixture)

| Field | Before | After | Why |
|---|---|---|---|
| `health.debtToEquity` | 55 | 0.55 | unit (the fixture's balance sheet agrees within 10×) |
| quality pillar | 65 | 80 | 50 + 20 (ROE) + 10 (margin), with no −15 at 0.55× |
| `researchScore.total` | 55.91357202 | 59.66357202 | +15 × 25% (quality weight; every pillar observed) = +3.75 |

## Not verified, and not decided here

- **Whether Yahoo ever sends a negative `debtToEquity`** is UNVERIFIED (no vendor fetch was made). If it sends null
  for negative-equity issuers, the negative branches never run and those names read "debt/equity not reported". A
  company with **zero debt and negative equity** still reads "low leverage": a zero ratio carries no sign, and this
  package does not read book value's sign into the rubric.
- **Banks and insurers.** Debt/equity is not a meaningful leverage measure for them; that is `Q-154` / N10.
- **Q-083 has not assessed the Research Score.** The score is already live on the Summary tab, and the owner decided
  on 2026-11-19 to keep it ("—" when sparse). This package corrects its inputs, and merging it moves a user-visible
  0–100 score by up to +6.25 points with no Q-083 review. Merging is the owner's decision; it is stated here so that
  decision is made knowingly.
