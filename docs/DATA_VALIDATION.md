# Data accuracy, “jumping” numbers, and validation plan

## What is real and what is example data

| Area | Source | Notes |
|------|--------|--------|
| Sector ETF prices (home, desk, tickers) | Yahoo Finance `quote` via `/api/prices` | Updates on your refresh interval; small moves are normal market ticks. |
| Stock charts | Yahoo `chart` via `/api/chart` | OHLC is vendor data. |
| Quant Lab (DCF, bands, technicals, fundamentals) | Yahoo `quoteSummary` + `chart` via `/api/fundamentals` and `/api/analytics` | Formulas are implemented in `lib/quant/*`; inputs are Yahoo fields (see code comments). |
| Short interest and share counts (stock and sector pages) | Yahoo Finance via `/api/darkpool` | Off-exchange (dark-pool) volume is not published by this source. |
| Portfolio risk alerts and stress scenarios | Fixed example inputs in the code | Labelled ILLUSTRATIVE; not your positions. |

## Root causes addressed

1. **Search capped at 5 results** — fixed: `/api/search` requests up to **50** Yahoo quotes (client asks for 40), filters non-tradeable types, uses `new YahooFinance()` like other routes.

## 50-sample check (automated)

From the project root (requires network):

```bash
npm run validate:data
# or: node scripts/validate-data-samples.mjs
```

This calls Yahoo `quote` for a diversified list of US symbols (megacaps, ETFs, some mid/small). It prints JSON with `ok` and `fail` arrays. Occasional failures are usually symbol formatting (e.g. `BRK.B` vs `BRK-B`) or Yahoo throttling — adjust symbol and retry.

**Not a performance backtest:** this script does not compute returns or strategy P&amp;L; it validates **data plumbing** (symbol resolves, finite positive `regularMarketPrice`).

## Plan for deeper correctness (optional next steps)

1. **Rate limits:** add caching headers or Redis for `quote` in production if traffic grows.
2. **Upgrade Next.js** past 14.2.5 per security advisory (see npm warning).
3. **Unit tests** for `lib/quant/*` with frozen Yahoo-shaped fixtures.

## Automated checks (run locally)

```bash
npm run validate:data   # 50 Yahoo quote() samples — exit 0 if all return valid price
npm run check:smoke     # HTTPS checks vs production (override with SMOKE_BASE_URL=...)
npm run check:all       # both
```

**Full compile + typecheck:** use `npm run build` (runs Next lint + `tsc` via Next). On Windows, if `next` is not on PATH, run:

`node node_modules/next/dist/bin/next build`

**Note:** A bare `tsc --noEmit` without Next’s config may fail if `node_modules` is incomplete (e.g. missing `next-auth`); prefer `next build` for CI.

### Latest manual verification (representative)

| Check | Result |
|--------|--------|
| `validate:data` (50 tickers) | 50/50 OK |
| Production `GET /api/prices?tickers=AAPL,SPY` | JSON quotes, finite prices |
| Production `GET /api/search?q=microsoft&limit=5` | MSFT + related instruments |
| Production `GET /api/chart/AAPL?range=1mo` | Many daily candles, OHLC numeric |

## Compliance

Yahoo Finance data is subject to Yahoo’s terms; this app is informational only — not investment advice.
