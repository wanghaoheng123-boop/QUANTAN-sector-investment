# Manager's rendered pass — 2026-11-19, local `next dev` on the render copy (HEAD a63199e + uncommitted Q-160 desk)

Viewports: 1440x900 and 375x812. Data: live Yahoo via local API routes.

## Measured
- Phone 375px, documentElement.scrollWidth == clientWidth (no page-level horizontal overflow) on:
  /, /desk, /heatmap, /ma-deviation, /stock/AAPL, /sector/technology, /crypto/btc, /backtest.
  /ma-deviation has one element extending past the viewport inside a non-overflow container: `div.w-28 shrink-0` (no page scroll results; check clipping).
  Not measured at 375: /briefs, /commodities, /crypto, /portfolio, /portfolio/factor-attribution, /risk/scenarios.
- Tap targets under 32px tall: / 4, /desk 2, /ma-deviation 6, /heatmap 2.
- /api/backtest timing: local dev cold 8.1s, a second call 26.5s (concurrent with the page's own request). PRODUCTION
  https://quantan.vercel.app/api/backtest: cache MISS 14.3s, then HIT 1.2s (s-maxage=3600, swr=7200 at
  app/api/backtest/route.ts:198). Payload 696 KB. /api/backtest/live 0.48s, 27 KB.
  /backtest showed only a full-page spinner for 9–10s at 1440px (no skeleton, no partial content).

## Defects seen
- **Double minus sign, LIVE on /backtest Overview → Sector performance**: renders "−-0.04%" and "−-0.15% total"
  (Real Estate). components/backtest/SectorHeatmap.tsx:45,53,56 prefixes '−' when !isPositive and then prints
  (x*100).toFixed(2), which already carries '-'. Also bypasses lib/format.ts. Also in the aria-label.
- /backtest header shows two receipt times that disagree in wording: "Response: ~27s ago" and "Last computed … just now".
- /backtest headline: Portfolio return +1.55% (ann +0.36%) vs B&H avg +122.28% (excess −120.72%); Max DD −0.4%;
  Win rate 73.2% on 56 trades over ~4.4 years across 55 instruments. A 73% win-rate tile beside a portfolio that was
  almost entirely idle cash — the win rate is the most prominent "good" number and the least informative.
  "RETURN / MAX DD 1.00" from 0.36% / 0.4%.
  Page says results come from the research-only enhanced signal path, "so the regime-only rules this page documents
  do not describe them" — i.e. the page's own Strategy Rules section documents a different strategy than the numbers.
- /stock/AAPL phone: subtitle "Live prices & charts + Quant Lab (fundamentals, DCF scenarios, Codex frameworks)"
  — internal jargon ("Codex frameworks") in user copy; chart legend overlay (price/EMA/Dark Pool/News chips) covers
  the top of the chart on phone; label "DAILY+ BARS".
- /sector/technology desktop: a long "How to read this dashboard" explainer sits above the data; the primary content
  (chart, session move) starts below the fold.
- /ma-deviation: badges such as "Strong Buying"/"Buying" zones and subtitle copy about buy/sell — this is Q-153
  (PR #249 open); do not re-report.
- /risk/scenarios: demo-portfolio stress table with identical Δ 150.0 / Vega −1500 on every row (assigned to
  risk-portfolio specialist).
- /portfolio: trade-action banners = Q-150 (known).

## Looked fine
- Q-158 shell: sidebar, search, breadcrumbs, RTH pill consistent across pages at 1440.
- /heatmap: legend present, 11 tiles, timestamped.
- Q-160 /desk: hierarchy and segmented controls read cleanly at 1440; no overflow at 375.
