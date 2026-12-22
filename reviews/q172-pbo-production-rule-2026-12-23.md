# Q-172: the production rule has no usable PBO (2026-12-23)

**Result: inconclusive.** With this price window and three holding periods, the Probability of Backtest
Overfitting of the production rule can't be told apart from noise. Design invariant I5's PBO requirement
stays unmet. No claim of skill is supported.

## The defect
The benchmark printed PBO 0.6667 next to the production rule's statistics. That number ranks a different
rule: a slope and stop-loss research grid (`simpleBacktestSlice`). The benchmark, its results note,
`CLAUDE.md` and the PR template now say so. The committed `scripts/benchmark-results.json` is still
August's file: its PBO has no label, and its note still says PBO "has no implementation", which is
false. The next refresh of that file replaces both.

## What was tried
Trial T-0012 ranks the production rule at the three holding periods behind the engine default (20, 40
and 60 bars). It uses CSCV (Bailey, Borwein, López de Prado & Zhu 2017) on blocks of trading days shared
by all 56 names, a 61-bar purge and a 5-bar embargo (López de Prado 2018, ch. 7). Each half is scored by
per-trade net Sharpe divided by the square root of the holding period; without that scaling the 60-bar
hold is picked in nearly every split. The block-count rule and the noise test were fixed before the
first run. The verdict rule and the check for high values were added after it, when 0.4857 was already
known to sit inside the noise. The noise column runs the same steps on the same prices with the trading
days shuffled.

| Blocks | Splits | BUY labels | PBO | Noise, 5th to 95th percentile | Noise at exactly 0 / 1 | Buying every bar |
|---|---|---|---|---|---|---|
| 4 | 6 | 2,856 | **0** | 0 to 1 (mean 0.638) | 15.6% / 40.3% | 0 |
| 6 | 20 | 2,401 | **0** | 0 to 1 (mean 0.6338) | 6.1% / 20.2% | 0.8 |
| 8 | 70 | 1,923 | **0.4857** | 0.0571 to 1 (mean 0.6277) | 3.5% / 6.8% | 0.2 |
| 10 | 252 | 1,538 | **0.9365** | 0.0794 to 0.9841 (mean 0.6345) | 0.8% / 2.1% | 0.4841 |

## Why it can't be used
- **The block count decides the answer.** No block count is the right one, and the value covers almost
  the whole scale. Other settings move it too: at 8 blocks, shifting the inner block boundaries by up to
  10 days gives 0 to 0.49, and a 20-bar embargo instead of 5 gives 0.
- **Every value is inside the noise range.** At 8 blocks, the pre-chosen setting, noise reaches 1 often
  enough that no result could have shown overfitting at the 5% level. At 4 blocks noise sits at exactly
  0 in 15.6% of draws and at exactly 1 in 40.3%, so no result could have stood out there at either end.
- **There is little independent data.** 1,127 trading days hold about 18 separate 61-bar windows.
- **Three choices are too few to rank.** Noise averages near 2/3 here, not 1/2, so 0.4857 is not "better
  than 0.5", and it is not an improvement on 0.6667.

It also says nothing about whether the BUY signal works. It is only about choosing a holding period. The
56 names are a present-day survivor list.

A second implementation, written without seeing the first, gave PBO 0, 0, 0.51 and 0.95. The gaps come
from three conventions (holidays when only BTC trades, how the embargo counts BTC's weekend bars, and
rounding of block boundaries). With those matched, every label count and PBO above is exact.

## What was not merged, and why
The code for this measurement is on the branch `fix/q172-pbo-production-rule` at `35dc48f`. Merging it
would put an inconclusive number where the benchmark's I5 check looks for a PBO, at the cost of about
1,240 lines and a run of several minutes. To repeat it, check out that commit and run `npm run pbo`.

## Also corrected
`medianLogit` took the upper of the two middle values for the grid's 6 splits. It is now a true median:
-0.1178 becomes -0.362 on the same data. The older published value, -0.6061, used August's prices; the
same code on those prices still gives it. The PBO itself is unchanged at 0.6667.
