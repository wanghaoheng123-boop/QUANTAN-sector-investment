# Q-190: exchange holidays no longer count as trading days (25 December 2026)

**What was wrong.** Trades are grouped into blocks of one holding period, counted in trading days.
The list of trading days was every weekday on which any instrument has a bar. Bitcoin has a bar on
every day, so 52 exchange holidays in the committed price files counted as trading days. The blocks
came out too short and the effective sample too large. The error flattered the result.

**What changed.** Trading days come from the instruments without weekend bars. The engine already
used this rule for "sessions behind"; it is one function now (`regularCalendars` in
`lib/quant/effectiveSampleSize.ts`). A holiday trade is carried to the trading day before it, as a
weekend trade was already. With round-the-clock instruments only, every weekday counts, as before.

**Before and after** (`npm run benchmark`, committed price files, 25 December 2026)

| Figure | Before | After |
|---|---|---|
| Blocks with trades | 56 | 52 |
| Mean cluster size | 9.11 | 9.60 |
| Design effect | 2.99 | 3.11 |
| Effective sample | 129 | 124 |
| Deflated Sharpe ratio | 0.268 | 0.257 |
| Probabilistic Sharpe ratio against zero (only in the JSON file) | 0.951 | 0.947 |
| Every other line of the printed benchmark | | the same |
| Whole answer of `/api/backtest` | | the same, character for character |

The verdict does not change: no claim of skill is supported. No CI floor changed.

The page does not change because Bitcoin is left out of the backtest summary: one coin costs more
than the largest position. If it ever joins, the page uses the corrected rule as well.
