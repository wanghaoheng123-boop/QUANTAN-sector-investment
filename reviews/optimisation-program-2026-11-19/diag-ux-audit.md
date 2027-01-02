Legend: OK / GAP / BAD. "Q-153", "Q-114" etc. in a cell mean the defect there is already known. UNVERIFIED = needs a rendered browser check (see section 5). Working notes W1–W30 with full evidence are appended below the report.

## 1. PER-PAGE SCORECARD

Dims: 1 design system · 2 hierarchy · 3 data states · 4 uncertainty/meaning · 5 a11y · 6 phone · 7 perf · 8 navigation · 9 copy · 10 tests

| Rank | Page | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | /backtest | BAD | BAD | BAD | BAD | BAD | GAP | BAD | OK | BAD | GAP | The page blocks entirely on 696 KB/14 s. Its freshness badge goes "Live" and then red "Stale — refresh" on a 1 h artifact. Double minus. Win rate is the most prominent "good" number, with no definitions. Tabs and sort headers are not keyboard-correct. Advice-like regime copy. |
| 2 | /crypto/btc | GAP | OK | BAD | GAP | GAP | UNVERIFIED | OK | GAP | Q-153 | GAP | The "LIVE" pill tracks the Kraken candle socket while the headline price may come from REST. The price has no vendor time. A missing 24h open renders as green ▲0.00%, and missing H/L fall back to the current price. |
| 3 | /portfolio | GAP | BAD | BAD | BAD | GAP | OK | OK | OK | BAD | BAD | Schema drift: the data file exists, but the page reads keys that are gone. It always tells users to "Run npm run portfolio:backtest". Nested `<main>`. Banner is Q-150. |
| 4 | /ma-deviation | GAP | GAP | BAD | GAP | GAP | GAP | OK | GAP | Q-153 | BAD | Freshness badge runs our 5-min compute clock against live thresholds on daily bars. The spectrum axis is mislabelled. The "table" is a div grid with ~16 px sort buttons and a ~500 px minimum width. |
| 5 | /stock/[ticker] | GAP | GAP | Q-114 | GAP | GAP | BAD | OK | OK | GAP | OK | On a phone the chart legend overlays up to about half the canvas and advertises Dark Pool/News markers that no longer exist. "Codex" jargon. Options panels use gray-500 text. |
| 6 | /sector/[slug] | GAP | BAD | GAP | GAP | GAP | UNVERIFIED | OK | OK | BAD | OK | Explainer sits above the data. Inline tooltips make predictive and valuation claims. The quote's only freshness cue is an 8 px coloured dot. |
| 7 | /commodities | GAP | OK | GAP | OK | GAP | UNVERIFIED | GAP | OK | OK | BAD | Shows our poll clock, not the vendor time, and no session state. Duplicates the desk's commodity table. "Open →" links have no context. No phone strategy for the action column. |
| 8 | /heatmap | GAP | OK | GAP | OK | GAP | OK | GAP | OK | GAP | BAD | Shows our poll clock only (`quoteTime` unused). Legend reads "Bearish/Bullish". Flat 0.00% is painted green. Sector names in white/70 on extreme tiles (contrast UNVERIFIED). |
| 9 | /risk/scenarios | GAP | GAP | GAP | GAP | GAP | OK | GAP | OK | GAP | BAD | Nested `<main>`. "Phase 16" developer copy. Unformatted P&L. Wholesale client component for a static table. The numbers belong to the risk specialist. |
| 10 | /desk (Q-160 WIP) | OK | OK | GAP | OK | GAP | OK | GAP | OK | OK | GAP | Sound redesign. Remaining work is listed in §3. |
| 11 | /briefs, /briefs/sector/[sector] | GAP | OK | GAP | OK | OK | UNVERIFIED | OK | GAP | GAP | BAD | The "Live data" pulse reflects provider health, not age. Missing P/E or yield tiles vanish instead of reading MISSING. Hex up/down colours. "Refreshes every 5 minutes" claim. |
| 12 | / (Q-158) | OK | OK | GAP | OK | OK | GAP | OK | OK | OK | OK | Fold into #254: no vendor-time badge; "Sectors up today" on a closed market; "Received" is our clock; tap targets below 32 px come from the shell. |
| 13 | /portfolio/factor-attribution | OK | OK | OK | OK | GAP | OK | OK | OK | GAP | GAP | A model refusal page. Only issues: nested `<main>`, and it shows users "design invariant I8" and a source path. |
| 14 | /auth/signin | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | Fine. |
| — | /crypto | n/a: redirect (app/crypto/page.tsx) |

## 2. CROSS-CUTTING FINDINGS (ranked by user impact × confidence)

**UX-1 · The shared freshness badge misreports on derived artifacts, hides age when alarmed, is colour-only in compact mode, and is a chatty live region · HIGH**
- Evidence:
  - components/DataFreshnessIndicator.tsx:83 runs a 1 s tick. The root at :161 is `role="status"`, aria-live polite. Compact mode hides the text (:167).
  - In the `recent` state the visible text is "~Ns ago" in seconds (lib/data/freshness.ts:79-81, :122-125). It changes every second inside a live region.
  - `stale` renders "Stale — refresh" and `cached` renders "Cached". Neither shows the age; it lives only in aria-label/title. Design invariant I2 requires "STALE with age".
  - Three sites feed it OUR compute clock with no `calendar`:
    - app/backtest/page.tsx:188-192 (`_cachedAt`, 1 h TTL)
    - app/ma-deviation/page.tsx:251-255 (5 min TTL, daily bars)
    - components/backtest/LiveSignalsPanel.tsx:246-248 (60 s TTL)
  - So each shows a pulsing green "Live" just after a compute and red "Stale — refresh" after 120 s. Refresh does not help. Within the 1 h TTL the server returns a module-cache hit with `_cached:true` (app/api/backtest/route.ts:26,210-212), which turns the badge amber "Cached" with the age hidden. A CDN or browser layer may instead return the same `_cached:false` body. Neither tells the user how old the backtest is.
  - Compact mode leaves an 8 px dot as the only visible cue at app/sector/[slug]/page.tsx:332, components/crypto/BtcQuantLab.tsx:323 and components/crypto/LiquidationsPanel.tsx:53.
  - Q-114 (done) unified the classifier but covered none of this.
- What the user experiences:
  - Backtests and daily-bar boards labelled "Live", then a red alarm after two minutes that cannot be cleared.
  - Sighted users must decode coloured dots.
  - Screen-reader users hear "~11s ago, ~12s ago…" roughly 110 times per cycle.
- Proposed fix (in the shared primitive):
  - (a) `mode:'artifact'` with `ttlSec`. It renders "Computed 4m ago", never "Live", and is stale only past the TTL. Where available, it ages the newest underlying bar, not the compute.
  - (b) Alarm states carry visible age: "Stale · 3m 05s", "Cached · 41m".
  - (c) Compact mode keeps a one-word label.
  - (d) A separate sr-only live node announces only degradations (to stale, cached, unknown or delayed). The ticking age stays outside the live region.
- Files: components/DataFreshnessIndicator.tsx, lib/data/freshness.ts; then the three consumers.
- Effort M. Needs render check: yes (SR, dwell).

**UX-2 · /backtest is all-or-nothing on a 696 KB payload · HIGH**
- Evidence:
  - app/backtest/page.tsx:117-127 returns a full-page spinner, and :129-140 a full-page error. Both use `bg-black`, off the Q-158 surface.
  - Everything waits on /api/backtest (prod MISS 14.3 s): header, ticker filter, strategy rules, and the independent LiveSignalsPanel (own 27 KB, 0.48 s fetch, mounted at :365).
  - Two receipt vocabularies sit side by side (:188-196 badge plus `formatFreshness(computedAt)`).
  - `unmatchedTickers` (Q110-P1) is read by no UI file. The free-text "+ Add X" therefore filters silently to fewer rows or "No portfolio figures".
- User experience: 9–14 s of spinner with no content. A typo'd ticker silently vanishes.
- Fix:
  - Render the shell, rules and a KPI skeleton immediately.
  - Mount the Signals tab independent of `data`.
  - Longer term, split /api/backtest into a summary and on-demand per-instrument detail. Measure the payload: do not assume.
  - Render `unmatchedTickers`.
- Files: app/backtest/page.tsx (+ route split later).
- Effort M (L with the route split). Needs render check: yes (timing).

**UX-3 · /crypto/btc headline asserts LIVE from the wrong socket and fabricates values · HIGH**
- Evidence:
  - BtcHeader.tsx:41-52 shows LIVE when `wsConnected`. app/crypto/btc/page.tsx:40,86 sources that from useBtcKlineWs (Kraken candles).
  - The price comes from useBtcPriceWs: Coinbase WS, falling back to REST (:86) and then CoinGecko (:112).
  - `BtcPriceSnapshot` (:8-15) has no timestamp.
  - A missing `open_24h` sets the change to 0 (:52-54), and `?? 0 >= 0` (BtcHeader.tsx:13) paints it green ▲0.00%.
  - Missing high/low fall back to `|| price` (:59-60).
- User experience: a REST-fallback price under a green LIVE pill, and invented H/L and 0% values. These are Q-145's defect class on a path Q-145 did not touch.
- Fix:
  - Carry `quoteTime` (Coinbase `time`) and `source` on the snapshot.
  - Drive the pill from the price snapshot's age via DataFreshnessIndicator (`calendar='always-open'`).
  - Use null, not 0 or price, for missing fields, and render "—".
- Files: components/crypto/BtcHeader.tsx, components/crypto/hooks/useBtcPriceWs.ts, app/crypto/btc/page.tsx.
- Effort S–M. Needs render check: yes (block the Coinbase wss).

**UX-4 · /portfolio is permanently empty because its schema drifted · HIGH (whole page)**
- Evidence:
  - app/portfolio/page.tsx:15 is an unvalidated `as PortfolioBacktestJson` cast that reads `ranking`/`computedAt`.
  - scripts/portfolio-backtest-results.json (136 KB) now has timestamp, version, protocol, selectedConfig, oosValidation, isRanking, … and neither of those keys.
  - So :36 always tells users "Run `npm run portfolio:backtest`".
- User experience: a developer instruction, and a false "no data".
- Fix:
  - Validate with zod at the boundary.
  - Render the pre-registered `oosValidation` with window and n, or an explicit refusal in the style of /portfolio/factor-attribution.
  - Do NOT revive "Best config / Win rate" from `isRanking[0]`. That is the in-sample best of a grid, green, with no n (design invariant I5).
- Files: app/portfolio/page.tsx.
- Effort S, but needs a quant sign-off. Needs render check: whether prod bundles scripts/*.json for readFileSync is UNVERIFIED.

**UX-5 · /heatmap and /commodities show our poll clock, not the vendor's, and run their own polling loops · MEDIUM-HIGH**
- Evidence:
  - app/heatmap/page.tsx:28-63 polls every 15 s and :94 shows "Poll · <LocalTime>". `quoteTime` is declared at :15 and never read.
  - app/commodities/page.tsx:30-67 polls every 20 s and :91 shows "Last update". The vendor time is unused there too.
  - Neither page has a DataFreshnessIndicator or session state. On phones the header MarketStatus is `hidden sm:flex` (app/layout.tsx:92), so a phone user on a weekend sees Friday's moves next to a fresh-looking clock.
- Fix: use `useLivePrices` (or the multiplexed SSE path), add `DataFreshnessIndicator calendar="us-equity"` fed from vendor `quoteTime`, and delete both private loops.
- Files: app/heatmap/page.tsx, app/commodities/page.tsx.
- Effort M. Needs render check: no for the logic.

**UX-6 · Signed-percent formatting bypasses lib/format; the live double minus · MEDIUM (live defect)**
- Evidence:
  - components/backtest/SectorHeatmap.tsx:45 (aria-label), :53 and :56 prefix '−' and then print `toFixed`, which carries its own '-'. This renders "−-0.04%".
  - Isolation is checked with a positive control (diag-ux/signsearch.sh). The pattern `? '+' : '−|-'` hits exactly SectorHeatmap :45/:53/:56 and nothing else. The double-quote variant finds 0 hits. A hard-coded `-${…}` prefix finds only KeyMetricsStrip.tsx:105, which applies Math.abs and is correct. SectorCard.tsx:58, app/desk/page.tsx:247 and TradeLog.tsx:80/98 use Math.abs, and InstrumentTable.tsx:148 gates on >0.
  - Hand-rolled sign and `toFixed` are still common: heatmap :132, commodities :155,160, ma-deviation :117,408,466,522,537, stock :694, BtcHeader :63.
- Fix: add `formatSignedPercent` (U+2212, one place) to lib/format.ts and adopt it. Add a SectorHeatmap test asserting a single minus. The test fails today.
- Effort S. Needs render check: no.

**UX-7 · /backtest KPI strip: the hierarchy flatters, and there are no definitions or uncertainty · MEDIUM-HIGH**
- Evidence: components/backtest/KeyMetricsStrip.tsx:69-121.
  - Six equal tiles.
  - Win Rate is coloured green above 50% (:113), against a ~54% base rate.
  - "Return / Max DD" is cyan at ≥1 (:96), computed from 0.36%/0.4%.
  - No exposure / time-in-market tile, no interval on win rate.
  - Zero metricGlossary use, although the glossary has sharpe, winRate, profitFactor, maxDrawdown, excessVsBuyHold and annualizedReturn.
- User experience: the render notes' "73% win rate beside an idle portfolio".
- Fix:
  - Lead with Excess vs B&H and exposure.
  - Neutral colour for win rate, with a Wilson interval and n.
  - MetricTooltip from the glossary on every tile.
  - Coordinate with the quant specialist.
- Effort M. Needs render check: no.

**UX-8 · The chart legend covers the chart on phones and explains markers that do not exist · MEDIUM**
- Evidence:
  - components/KLineChart.tsx:366 positions the legend `absolute … left-3 right-3 z-10 max-h-[min(40vh,220px)]` over a 280–420 px canvas (hooks/useKLineChart.ts:380-384).
  - :422-429 render "● Dark Pool" and "▲ News" chips. A grep of KLineChart, useKLineChart and klineTypes finds zero marker code (removed by Q-096).
- Fix: delete both chips; below `sm`, render the legend statically above the canvas.
- Files: components/KLineChart.tsx.
- Effort S. Needs render check: yes (375×812 overlap measurement).

**UX-9 · Tabs and sortable headers are hand-rolled four ways, two of them incomplete · MEDIUM**
- Evidence:
  - /backtest (app/backtest/page.tsx:335-345) and BtcTabBar.tsx:26-40 have role=tab and aria-selected, but no aria-controls, tabpanel, roving tabindex or arrow keys.
  - /sector (:404-421) and /stock (:411-428) each duplicate the full pattern.
  - Sortable headers in LiveSignalsPanel.tsx:289 are `<th onClick>`, so not focusable. InstrumentTable.tsx:96-102 does it right.
  - /ma-deviation (:352-364) is a div grid with 11 px, unpadded sort buttons and no table semantics.
- Fix: extract `components/ui/Tabs.tsx` and `components/ui/SortableTh.tsx`, then adopt them.
- Effort M. Needs render check: keyboard pass.

**UX-10 · Advice-like, predictive and jargon copy outside Q-153; the guard is too narrow · MEDIUM (regulatory)**
- Evidence:
  - skill-wording.test.ts:72 bans only `alpha|outperform*`.
  - Live phrases:
    - app/sector/[slug]/page.tsx:306 "often precedes a leg up"
    - :310 "potential capitulation reversal"
    - :314 "P/E < 15× = relatively cheap, > 25× = expensive"
    - :318 "a rally on weak volume is suspect"
    - LiveSignalsPanel.tsx:114 "selective buying in corrections", :119 "Risk-off environment", :124 "Awaiting setups"
    - LiveSignalsPanel.tsx:223 a "BUY only" filter and :299/:386 a per-BUY "Size" column on today's data
    - app/stock/[ticker]/page.tsx:699 "volatility-aware buy/sell bands … Codex-style allocator checklists", :376 "Codex frameworks"
    - FrameworksTab.tsx:13 "QUANTAN Investment Codex (pillars / sprints)"
    - app/backtest/page.tsx:181 "Regime SSOT"
- Fix:
  - Neutral, measurement-only wording through metricGlossary.
  - Widen the guard with a phrase list.
  - Route the "Size" column and BUY filter through Q-083 (owner gate).
- Effort S (copy) plus an owner decision.

**UX-11 · The up/down colour token exists but only Q-158 surfaces use it · MEDIUM (consistency; values owner-gated)**
- Evidence:
  - `--color-up/--color-down` (app/globals.css:24,29) are used only by app/page.tsx, SectorCard.tsx and app/desk/page.tsx.
  - Elsewhere: text-emerald-400 ×51, text-green-400 ×29, text-red-400 ×65, plus up/down hex literals in 13 files (useKLineChart.ts ×10, LiveBriefClient.tsx ×5, …).
  - tailwind `accent.green/red` has 0 uses.
  - The token's own comment (globals.css:25-29) says "was #ff6b7a … #ff6b7a clears it", which contradicts itself.
  - Options components use the `gray` scale, with text-gray-500 on real text (OptionsChainTable.tsx:173,185; GexChart.tsx:22,41,219; FlowScanner.tsx:53,67,76; MaxPainGauge.tsx:82; stock :548,623,635). Contrast is ≈3.9:1 by my arithmetic.
- Fix:
  - An owner decision on the one green and the one red.
  - Then a mechanical pass routing them through `text-[var(--color-up)]` or a Tailwind alias.
  - The gray-500 → slate-400 move is also contrast, so it is owner-gated under the house rule.
- Effort M. Needs render check: axe.

**UX-12 · Wide tables have no phone strategy · MEDIUM**
- Evidence: zero `sticky` and zero responsive hidden columns in LiveSignalsPanel (13 columns), InstrumentTable, TradeLog (11 columns), AnalysisTab and OptionsChainTable.
- /commodities hides 2 columns but leaves the action column unpinned. The desk solved exactly this in Q-115 and kept it in Q-160.
- User experience: horizontal scroll inside the card loses the ticker column.
- Fix: a shared table shell with a sticky first column and priority-hidden columns.
- Effort M. Needs render check: yes (375/320 per table).

**UX-13 · The explainer sits above the data, and DashboardGuide renders open during SSR on phones · MEDIUM**
- Evidence:
  - app/sector/[slug]/page.tsx:342 mounts the guide before the tabs and chart (:404/:456).
  - components/DashboardGuide.tsx:108 `isOpen = hydrated ? open : true`, so it opens and then collapses on phones (CLS UNVERIFIED).
  - :124 places an `<h2>` inside a `<button>`.
- Fix: move the guide to the page bottom (as Q-160 did on the desk) or collapse it by default; render the heading outside the button.
- Effort S. Needs render check: CLS.

**UX-14 · Landmark and structure defects · LOW-MEDIUM**
- Nested `<main>` inside the layout's `<main id="main-content">` (app/layout.tsx): app/portfolio/page.tsx, app/portfolio/factor-attribution/page.tsx, app/risk/scenarios/page.tsx.
- Emoji in headings (ma-deviation "📊", "📖") and emoji regime markers (LiveSignalsPanel.tsx:105-121).
- Per-page private breadcrumbs duplicate the shell's: ma-deviation :233-236, BtcHeader :28-34, briefs "← Markets".
- Effort S.

**UX-15 · Test blind spots on the surfaces with live defects · MEDIUM (process)**
- Never imported by any test (script: diag-ux/untested.sh): DataFreshnessIndicator, SectorHeatmap (it would have caught UX-6), BtcHeader (UX-3), BtcTabBar, BacktestMetricCard, EquityCurveChart, MetricTooltip, MarketStatus, GexChart, OptionsChainTable, FlowScanner, MaxPainGauge, IndicatorPanel, SessionMoveCard, WatchlistButton and others.
- Pages with no page-level test: /heatmap, /ma-deviation, /commodities, /crypto/btc, /briefs, /briefs/sector, /portfolio, /portfolio/factor-attribution, /risk/scenarios.
- KeyMetricsStrip is covered, by __tests__/components/backtest/backtestHonesty.test.tsx.
- Dimension 7, chart instance leaks: OK. hooks/useKLineChart.ts:636-660 calls `remove()` on every chart and `disconnect()` on the ResizeObserver; components/backtest/EquityCurveChart.tsx:138 disconnects its observer.
- Fix: each package below adds the failing-first test for its own surface.

**Fold into PR #254 (Q-158 files, not standalone):**
- MarketStatus is hidden below 640 px (app/layout.tsx:92), so phone users never see OPEN/CLOSED.
- The home page has no vendor-time badge. Its "Received" is our clock, and its "Sectors up today" counts the last session's moves on a closed market.
- `price ?? 0` then `.filter(price > 0)` silently drops an instrument from the tape (app/page.tsx:227).
- The shell's sub-32 px tap targets (SiteNav mobile toggle `p-1.5`, SiteNav.tsx:399) account for 2 of the small targets on every page.
- The contradictory `--color-down` comment.
- Token adoption scaffolding.

## 3. Q-160 ASSESSMENT (app/desk/page.tsx, uncommitted; compared with `git show HEAD:app/desk/page.tsx`)

**Verdict: sound direction; mostly meets the criteria. Not done.**

Against each acceptance criterion:

- **Readable at 320–375 px without page overflow: MET at 375 (manager measured). 320 is UNVERIFIED.**
  - At <640 px it shows Symbol (+ a 64 px truncated name), Last, Chg and a sticky Drill.
  - The secondary sector link stays hidden on phone, as at HEAD.
  - Controls wrap.
- **Refresh cadence preserved: MET.** Same REFRESH_MS, passed through (page.tsx:16,61-63).
  - Pre-existing defect, unchanged: "2s" is inert. `dedupingInterval` stays 5000 (hooks/useLivePrices.ts:72), and SWR 2.4.1 polls `WITH_DEDUPE`, clearing the marker 5 s after completion (node_modules/swr/dist/index/index.mjs:409,610-611).
  - So "2s" fetches about every 6 s plus request time, which may be slower than "5s". UNVERIFIED in the network tab.
  - The new guide copy hedges this (:307). The test only asserts the knob is passed (DeskPage.test.tsx:101-108).
- **Watchlist filtering preserved: MET and improved.** It now combines with the group filter, with an actionable empty state (:285-293). Hydration gating is kept (:75,137).
- **Links preserved: MET.** Chart link with `aria-label="Open X chart"` (:256-262); sector link at ≥sm.
- **Keyboard controls: MET.** All are buttons with `aria-pressed` inside labelled groups (:119-166); the table has a caption and `th scope=row`.
  - New regression: the Refresh button is `disabled={isValidating}` and relabels itself "Refreshing" with a spinning icon (:108-113).
  - `isValidating` is true for every background poll. So the button disables, spins and relabels every ~5 s, and a keyboard Enter during a poll is swallowed (focus behaviour UNVERIFIED).
- **Missing data, vendor timestamps, freshness and fetch failures visible and accurately labelled: LARGELY MET, with real improvements over HEAD.**
  - HEAD hid the desk's only freshness badge below `sm` (HEAD :162-164). Q-160 shows it at all widths.
  - It marks retained values `cached` on fetch error (:173).
  - It says "Newest vendor timestamp … individual quotes may be older" (:178).
  - It shows a role=alert degraded banner (:180-186).
  - Per-field missing state and sign are kept, including a measured flat zero (:220-248).

**What remains before done:**
1. **Polling halts silently after an outage.**
   - SWR `execute()` skips revalidation while an error is cached (index.mjs:607-614). With `errorRetryCount: 3` and `revalidateOnFocus: false` (useLivePrices.ts:73-79), the desk stops polling for good after a few minutes of outage, until a manual Refresh or a network reconnect.
   - The banner (:182-184) does not say monitoring stopped.
   - Fix: say "Polling paused after repeated failures — Refresh to retry", or set `onErrorRetry` so it keeps retrying at the slow cadence.
2. **The badge aggregates with MAX, the most flattering choice.** One fresh row keeps it green while other rows are hours old; the copy is honest, but a stale row is invisible. Add a per-row stale marker (row `quoteTime` older than the latest session), or show "N of 28 older than X".
3. **Loading renders as MISSING.** `isLoading` is never read, so the first paint shows "—" in every cell, and the page's own guide defines a dash as missing (:303). Add a loading row state.
4. **Refresh button.** Track manual-refresh pending in local state rather than `isValidating` (see above).
5. **Dead code ratified by a test.** `refresh = () => swr.mutate()` (useLivePrices.ts:133) never rejects: SWR's bound mutate catches fetch errors into state (node_modules/swr/dist/_internal/config-context-12s-CCVTDPOP.mjs:262-280). So `manualRefreshError` (:58,65,83-93) is unreachable. The tests at DeskPage.test.tsx:124-146 pass only on `refresh.mockRejectedValue`, a contract the real hook cannot produce. Delete the branch and the tests, or test against real SWR.
6. **"2s" option.** Pass `dedupingInterval: REFRESH_MS[key]`, or drop the option. Add a test with fake timers that counts fetches, not one that asserts the prop.
7. **Saved column.** It uses "—" for "not saved" (:252), which collides with the page's dash-means-missing rule. Before hydration it announces "Not saved" when the answer is unknown.
8. **Nits.**
   - The section count badge (:201) has no accessible label ("5" alone).
   - % is formatted by hand (:247) rather than through lib/format.
   - DashboardGuide is shared, so UX-13 changes affect the desk too.
9. Items 1, 2 and 6 touch hooks/useLivePrices.ts, whose only consumer is the desk. Keep them inside Q-160 rather than in another package.

## 4. PROPOSED WORK PACKAGES (disjoint file sets; WP-1 lands first)

**WP-1 · Shared display primitives**
- Files: components/DataFreshnessIndicator.tsx, lib/data/freshness.ts, lib/format.ts (add `formatSignedPercent`), lib/metricGlossary.ts (ALL new keys land here so later packages only read it: returnOverMaxDd, exposure/timeInMarket, instrumentsIncluded, high52w, low52w, pe, volume, topHoldings, each a neutral definition), NEW components/ui/Tabs.tsx, NEW components/ui/SortableTh.tsx, NEW __tests__/components/DataFreshnessIndicator.test.tsx, __tests__/format.test.ts.
- Additive API only, so existing consumers are unchanged.
- Acceptance (each test fails at HEAD):
  - (a) Render `recent` and advance fake timers 5 s: the text of the live-region node is unchanged.
  - (b) `stale` output contains the age text, e.g. "3m".
  - (c) `compact cached` renders the visible text "Cached".
  - (d) `mode='artifact' ttlSec=3600` at age 300 s contains neither "Live" nor "Stale"; at age 4000 s it contains "Stale".
  - (e) `formatSignedPercent(-0.0004)` yields exactly one minus (U+2212).
  - (f) Tabs: ArrowRight moves focus and selection; each tab has `aria-controls` that resolves to a tabpanel.
  - (g) `getMetric()` returns a definition for every new key.

**WP-2 · Backtest surface (after WP-1)**
- Files: app/backtest/page.tsx, components/backtest/SectorHeatmap.tsx, KeyMetricsStrip.tsx, BacktestMetricCard.tsx, LiveSignalsPanel.tsx, InstrumentTable.tsx, TradeLog.tsx, AnalysisTab.tsx, __tests__/components/backtest/*.
- Acceptance:
  - SectorHeatmap test: −0.0004 renders "−0.04%" with exactly one minus, including the aria-label.
  - With /api/backtest pending forever, the page renders the h1, the tablist and the Signals tab content. The test fails today.
  - The header badge uses artifact mode, so 130 s after load there is no "Stale" text (fake timers).
  - `unmatchedTickers: ['XYZ']` renders a visible "XYZ not found".
  - LiveSignalsPanel headers are buttons reachable by Tab, with Enter toggling `aria-sort`.
  - Every KPI tile has a MetricTooltip; Win Rate is not green-coded.
  - Regime copy contains no buy/sell verbs. The "Size" column and BUY filter wait on Q-083.
  - At 375 px every backtest table keeps the ticker column visible after horizontal scroll (render).
  - KPI order and exposure tile need quant agreement.

**WP-3 · Market-quote boards (after WP-1; the /ma-deviation half waits for PR #249/Q-153, which edits the same file)**
- Files: app/heatmap/page.tsx, app/commodities/page.tsx, app/ma-deviation/page.tsx, NEW __tests__/components/{Heatmap,Commodities,MaDeviation}Page.test.tsx.
- Acceptance:
  - Heatmap and commodities render DataFreshnessIndicator from vendor `quoteTime` (test: a quote with Friday's stamp on a mocked Sunday shows "At close", not a fresh time).
  - Neither page calls `setInterval`+`fetch` itself; both use useLivePrices or the SSE hook (grep).
  - The heatmap legend says Down/Up, not Bearish/Bullish, and a 0.00% tile is neutral.
  - Commodities: the chart link's accessible name includes the ticker, and the action column is sticky, so at 375 and 320 the link is inside the viewport (render).
  - ma-deviation: badge in artifact mode; the spectrum axis tick at −10% sits at the same x as a −10% bar end (test the scale function); sort buttons are at least 24×24 px.

**WP-4 · BTC header and chart legend (independent of WP-1 except the badge)**
- Files: components/crypto/BtcHeader.tsx, components/crypto/hooks/useBtcPriceWs.ts, app/crypto/btc/page.tsx, components/crypto/BtcTabBar.tsx, components/KLineChart.tsx, __tests__/components/KLineChart.test.tsx, app/stock/[ticker]/page.tsx (copy lines :376,:699 only), components/stock/quantlab/tabs/FrameworksTab.tsx (:13), NEW __tests__/components/crypto/BtcHeader.test.tsx.
- Does NOT edit __tests__/components/TickerPagesLiveTick.test.tsx (owned by WP-5).
- BtcQuantLab is excluded because it is Q-153's file.
- Acceptance:
  - A snapshot with `source:'rest'` and the Kraken socket connected does not render "LIVE".
  - A snapshot with missing `open_24h` renders "—" for change, not "▲ 0.00%".
  - Missing high/low render "—".
  - The KLineChart test asserts no "Dark Pool" or "News" legend text.
  - At 375×812 the legend's bounding box does not intersect the canvas (render).
  - The string "Codex" is absent from the stock page and FrameworksTab, asserted in WP-4's own new test, not in the shared guard.

**WP-5 · Sector page, guide, glossary, structure, portfolio**
- Files: app/sector/[slug]/page.tsx, components/DashboardGuide.tsx, __tests__/components/TickerPagesLiveTick.test.tsx (imports both the sector and stock pages; owned here), app/portfolio/page.tsx, app/portfolio/factor-attribution/page.tsx, app/risk/scenarios/page.tsx.
- Reads the glossary keys WP-1 added; does not edit lib/metricGlossary.ts.
- Acceptance:
  - The sector page's tablist precedes the guide in DOM order.
  - DashboardGuide SSR output (renderToString) is collapsed on first paint, with the heading not inside a button.
  - The rewritten sector tooltips contain none of the five current phrases (WP-5's own test).
  - Sector tooltips come only from `metricKey`.
  - /portfolio validates the file with zod. Against the current file it renders the OOS validation (or a refusal) and never the string "npm run". The test fails today.
  - No page under app/ renders `<main>`, since the layout owns it (grep test).
  - /portfolio content needs quant sign-off.

**WP-6 · Widen the copy guard (lands LAST, after WP-2, WP-4, WP-5 and PR #249 / Q-153)**
- Files: __tests__/architecture/skill-wording.test.ts only.
- Adds a phrase list: predictive and valuation claims ("precedes a leg up", "capitulation reversal", "cheap", "expensive"), trade verbs in regime copy ("selective buying", "Awaiting setups"), and internal jargon ("Codex", "SSOT", "Phase 16").
- Must land last because a wider guard goes red on copy owned by WP-2 (LiveSignalsPanel regime text), WP-4 (stock :699) and Q-153 (BtcQuantLab "BUY THE DIP").
- Acceptance:
  - Fails on a planted phrase in a fixture.
  - Green on the tree once its predecessors have merged.
  - Names one positive-control member, so an empty match set cannot pass vacuously.

Q-160 items stay with the Q-160 owner (§3). Q-158 items fold into #254.

## 5. RENDER-CHECK LIST (for the UNVERIFIED items)

1. /backtest @1440: on a cache-MISS load, does the "Response" badge show a pulsing "Live"? Wait 2.5 min: is it red "Stale — refresh"? Click Refresh: does it turn amber "Cached" with no visible age (module-cache hit), or stay red (same body from CDN/browser)? Either way, does anything tell the user how old the backtest is?
2. /desk @1440, Network tab: select 2s, then 5s, then 15s, and record the actual /api/prices request interval for each. Expected: 2s ≈ 6 s plus request time.
3. /desk @1440: Tab to Refresh, wait through a background poll. Does focus survive the disabled flip? Does the label flicker "Refreshing" every ~5 s?
4. /desk: block /api/prices for 3+ min, then unblock without touching the page. Does polling resume? Expected: no.
5. /desk @320×640: page and per-table overflow; is the Drill link visible?
6. VoiceOver (macOS) on /stock/AAPL or /desk during market hours, with the badge in the 10–120 s band: is the age announced every second?
7. /stock/AAPL @375×812: legend box height versus canvas height and the overlap fraction, with and without RSI; the "Dark Pool"/"News" chips are visible.
8. /crypto/btc: block `wss://ws-feed.exchange.coinbase.com` in DevTools. The price falls back to REST: is "LIVE" still shown? Is there any timestamp?
9. /commodities @375 and @320: per-table scrollWidth versus clientWidth; can "Open →" be reached without horizontal scroll?
10. /heatmap: axe color-contrast on the ±2% tiles (sector name in text-white/70 on green-600/red-600; my arithmetic gives ≈2.3:1 and ≈3.0:1).
11. /ma-deviation @375: spectrum labels against bar ends; whether 9 px labels inside short bars clip; the w-28 regime label clipping already noted; horizontal scroll of the grid table.
12. /sector/technology @375: Performance panel layout shift as the DashboardGuide collapses after hydration.
13. https://quantan.vercel.app/portfolio: does it show "Run npm run portfolio:backtest"?
14. axe on /portfolio, /portfolio/factor-attribution, /risk/scenarios: landmark-main-is-top-level / landmark-no-duplicate-main.
15. /stock/AAPL Options tab: axe color-contrast on the text-gray-500 items.
16. /backtest Overview/Instruments/Trades/Signals @375: does the ticker column stay visible after scrolling each table horizontally?

---

# diag-ux — interface diagnosis (working file, appended incrementally)

Read copy: scratchpad/render (HEAD a63199e + uncommitted Q-160). All paths repo-relative.

## Working findings (raw, appended as evidence lands)

- W1 SectorHeatmap double minus CONFIRMED from code: components/backtest/SectorHeatmap.tsx:45 (aria-label), :53, :56 — `isPositive ? "+" : "−"` then `(x*100).toFixed(2)` which carries its own "-". Repo-wide search for the same prefix pattern: the ONLY other unicode-minus prefixes are components/SectorCard.tsx:58 and app/desk/page.tsx:247, both use Math.abs() → correct; components/backtest/TradeLog.tsx:98 uses Math.abs at :80 → correct; components/backtest/InstrumentTable.tsx:148 gates on >0 → correct. So the defect is isolated to SectorHeatmap (3 sites incl. aria-label).
- W2 Up/down colour has a token (`--color-up`/`--color-down`, app/globals.css:24,29) but only Q-158/Q-160 surfaces use it (app/page.tsx:261,262,327; components/SectorCard.tsx:24; app/desk/page.tsx:26,27). Everything else hard-codes Tailwind greens/reds in THREE different greens: text-emerald-400 (51 uses), text-green-400 (29), plus emerald-300/500/600; reds text-red-400 (65), red-300/500/600. Tailwind `accent.green/red` (tailwind.config.js) has 0 uses. Hex literals for up/down in 13 files (hooks/useKLineChart.ts 10, app/briefs/sector/[sector]/LiveBriefClient.tsx 5, app/ma-deviation/page.tsx 4, ...). Also app/globals.css:25-29 comment says "was #ff6b7a ... #ff6b7a clears it" — the token comment contradicts itself (same value both sides), so nobody can tell which value passed AA.
- W3 MarketStatus pill is `hidden sm:flex` in app/layout.tsx (header) → on phone (<640px) the user never sees OPEN/CLOSED, the context that tells them a 42h-old price is normal. Phone users get freshness badges without the session context.
- W4 DataFreshnessIndicator is a chatty live region: components/DataFreshnessIndicator.tsx re-renders every 1s (setInterval 1000), root is `role="status" aria-live="polite"` (off only for unknown), and in the `recent` state (10–120s, lib/data/freshness.ts:79-81) the VISIBLE text is `~${formatAge(ageSec)} ago` with formatAge giving seconds (freshness.ts:122-125) → the live region text changes every second for up to 110 s; screen readers announce "~11s ago", "~12s ago"... Mounted on 9 sites (desk, sector x2, stock x2, ma-deviation, backtest, BtcQuantLab, LiveSignalsPanel, LiquidationsPanel). Fix: aria-live only on KIND transitions (render a visually-hidden live span keyed on kind; keep the ticking age outside the live region). Needs SR render-check.
- W5 Desk "2s" polling option is inert: hooks/useLivePrices.ts:72 sets dedupingInterval 5000 and Q-160 (app/desk/page.tsx:61-63) overrides only refreshInterval. SWR 2.4.1 interval polling calls revalidate(WITH_DEDUPE) (node_modules/swr/dist/index/index.mjs:610-611) and the dedupe marker is cleared only dedupingInterval AFTER the request completes (:409) → "2s" yields a network request about every 6 s, i.e. no faster than "5s". The Q-160 guide hedges ("requests may be deduplicated", page.tsx:307) but the control still advertises 2s; the test (__tests__/components/DeskPage.test.tsx:101-108) asserts the knob is PASSED, not what cadence results. Same defect existed at HEAD. Fix: pass dedupingInterval: REFRESH_MS[key] (or drop 2s). Needs network-tab check.
- W6 Q-160 manual-refresh error branch is unreachable: refresh = `() => swr.mutate()` (hooks/useLivePrices.ts:133); SWR bound mutate with no data → startRevalidate → revalidators[0] (node_modules/swr/dist/_internal/config-context-12s-CCVTDPOP.mjs:262-280) whose revalidate catches fetch errors into state and does not rethrow. So app/desk/page.tsx:58,65,83-93 (manualRefreshError) never fires; the tests at DeskPage.test.tsx:124-146 pass only because they mock `refresh.mockRejectedValue`, a contract the real hook cannot produce (test ratifies a mock, not behaviour). User impact nil (the error still surfaces through `error`), but dead code plus a misleading test.
- W7 Q-160 Refresh button flickers on every background poll: `disabled={isValidating}` and label `isValidating ? "Refreshing" : "Refresh"` + spinning icon (app/desk/page.tsx:108-113). isValidating is true for EVERY real network request, so every ~5 s the button disables, spins and relabels for the request duration. A keyboard user who presses Enter during a poll gets nothing. Fix: track manual-refresh pending in local state; leave background polling silent (the freshness badge already reports it). Needs render-check (focus on a focused button that becomes disabled).
- W8 Q-160 loading renders as MISSING: page never reads isLoading (useLivePrices returns it at :130); on first paint liveQuotes=[] so every Last/Chg cell is "—" (page.tsx:234,241) and the guide defines a dash as "that value is missing" (page.tsx:303). Same at HEAD. Fix: skeleton/"Loading" state when isLoading && no data.
- W9 Q-160 "Saved" column uses "—" for "not saved" (page.tsx:252) — collides with the page's own rule that a dash means a missing value (:303); before hydration has() is false, so it also asserts "Not saved" (aria-label) when the answer is unknown.
- W10 Desk polling STOPS after an outage, silently: SWR execute() skips revalidation while `getCache().error` is set (node_modules/swr/dist/index/index.mjs:607-614); useLivePrices has errorRetryCount 3 and revalidateOnFocus false (hooks/useLivePrices.ts:73-79). After 3 failed retries the desk never polls again until manual Refresh or a network reconnect. Q-160 banner (app/desk/page.tsx:182-184) says "Showing the last available quotes" but not that monitoring has halted. Belongs in Q-160 "remaining".
- W11 Freshness badge alarm states carry NO visible age: components/DataFreshnessIndicator.tsx `stale` → "Stale — refresh", `cached` → "Cached"; the age lives only in aria-label/title (not touch-reachable). Design invariant I2: "Stale data displays as STALE with age". Q-114 (done) unified the classifier, it did not cover this. This is the badge Q-160 relies on after a fetch failure ("Newest quote: Cached").
- W12 /backtest "Response" badge applies LIVE-QUOTE thresholds to a 1-hour backtest artifact: app/backtest/page.tsx header passes quoteTime=_cachedAt, cached=_cached, calendar default 'always-open'. Fresh compute returns `_cached:false, _cachedAt: Date.now()` (app/api/backtest/route.ts:229) → the badge says "Live" with a pulsing green dot for a backtest; after 120 s (lib/data/freshness.ts:81) it turns red "Stale — refresh", and Refresh re-requests a payload the server cache (route.ts:26,210-212, TTL 1h) returns unchanged, so the alarm cannot be cleared by the action it names — the same miscalibration CLAUDE.md I2 records for the closed market. Residual: with `s-maxage=3600, stale-while-revalidate=7200` (route.ts:198) a Vercel edge HIT serves a stored body that says `_cached:false` (the age via _cachedAt is still honest; the boolean is not). Fix: a `kind:'artifact'` / per-surface threshold (e.g. stale only past the TTL) or render "Computed <age> ago" without the live vocabulary; drop the duplicate formatFreshness line. Needs render-check at >2 min dwell.
- W13 /backtest full-page gate: app/backtest/page.tsx `if (loading) return <spinner>` (min-h-screen bg-black) — the header, ticker selector, strategy rules and the independent LiveSignalsPanel (own fetch of /api/backtest/live, 27 KB/0.48 s) are all held behind the 696 KB /api/backtest (14.3 s prod MISS). Error state likewise replaces the whole page. Also `bg-black` + inline gradient header lag the Q-158 workspace surface. Progressive path: render shell + rules + KeyMetricsStrip skeleton immediately; mount the Signals tab independent of `data`; stream the heavy payload (or split /api/backtest into summary + per-instrument detail). Keep the cache label honest when it arrives.
- W14 /backtest ticker filter: free-text "+ Add X" with no validation; /api/backtest returns `unmatchedTickers` (Q110-P1) but NO UI file reads it (grep: zero hits outside app/api) — an unmatched filter silently yields fewer rows / "No portfolio figures". Input has placeholder only, no label; the pill remove button is a bare "×" with no aria-label; page has 0 aria-labels.
- W15 /backtest KeyMetricsStrip (components/backtest/KeyMetricsStrip.tsx:69-121): six equal tiles, no definitions (no MetricTooltip/metricGlossary import), no exposure/time-in-market tile; Win Rate is coloured green when >50% (:113) — a threshold with no meaning against the ~54% base rate — and carries n but no interval; "Return / Max DD" coloured cyan at >=1 (:96) from 0.36%/0.4%. The render-notes hierarchy defect (73% win rate beside a mostly-idle portfolio) is a code-level ordering/colour choice. Fix: lead with Excess vs B&H + exposure; neutral colour for win rate with Wilson interval; wire glossary definitions.
- W16 Tabs: /backtest (app/backtest/page.tsx:335-345) and BtcTabBar (components/crypto/BtcTabBar.tsx:26-40) use role=tab/aria-selected but no aria-controls, no tabpanel, no roving tabindex/arrow keys; /sector (app/sector/[slug]/page.tsx:404-421) and /stock (app/stock/[ticker]/page.tsx:411-428) each hand-roll the full pattern (duplicated). Extract one `<Tabs>` primitive.
- W17 LiveSignalsPanel sortable headers are `<th onClick>` (components/backtest/LiveSignalsPanel.tsx:289) — not focusable, not keyboard operable (InstrumentTable does it right with a button in the th, InstrumentTable.tsx:96-102). Regime copy is advice-like: "selective buying in corrections." (:113), "Risk-off environment." (:118), "Awaiting setups." (:123), plus "BUY only" filter and a per-BUY "Size" column (:299, :386) on today's data — MAS/FAA-adjacent (route via Q-083; not covered by Q-153 which is ma200Regime copy). Emoji regime markers (:105-121).
- W18 /crypto/btc headline price: green "LIVE" pill asserted by the WRONG socket and no vendor time. components/crypto/BtcHeader.tsx:41-52 shows LIVE when `wsConnected`; app/crypto/btc/page.tsx:40,86 passes wsConnected from useBtcKlineWs (Kraken candle socket), while the headline price comes from useBtcPriceWs (Coinbase WS, falling back to /api/crypto/btc/quote at useBtcPriceWs.ts:86 and CoinGecko at :112). A REST-fallback price therefore renders under LIVE whenever Kraken is up. BtcPriceSnapshot (useBtcPriceWs.ts:8-15) has NO timestamp field, so no DataFreshnessIndicator can be attached. Also: missing `open_24h` → change and pct set to 0 (useBtcPriceWs.ts:52-54) → header renders green "▲ 0.00%" (BtcHeader.tsx:13,62-63 `?? 0 >= 0` is up) — Q-145's class of defect on the BTC path; missing high/low fall back to the current price (`|| price`, :59-60) so H and L are fabricated. Formatting bypasses lib/format (toLocaleString at BtcHeader.tsx:59,66-67).
- W19 Nullish→0 sweep (UI only): remaining coercions mostly colour-only (components/backtest/AnalysisTab.tsx:158,163 null Sharpe/Sortino coloured amber; PeriodSplitPanel.tsx:79 null annualised coloured green). Live-value ones: components/backtest/LiveSignalsPanel.tsx:95-97 `summary.buySignals ?? 0` etc. → a missing summary renders "0 BUY", feeds the regime label (:109-126) a fabricated zero breadth. app/page.tsx:227 `price ?? 0` then `.filter(price > 0)` silently drops an instrument from the tape (Q-158 file). app/ma-deviation/page.tsx:208-209 sort-only (OK).
- W20 Copy not covered by Q-153 or the skill-wording guard. Guard bans only /alpha|outperform*/ (__tests__/architecture/skill-wording.test.ts:72) — not "edge", "skill", or predictive claims. Live instances: app/sector/[slug]/page.tsx:306 "approaching 52W high after consolidation often precedes a leg up", :310 "Bouncing off 52W low with rising volume = potential capitulation reversal", :314 "P/E < 15× = relatively cheap, > 25× = expensive", :318 "Higher than 20-day average = institutional activity … a rally on weak volume is suspect" (unsourced predictive/valuation claims, I5 + Q-083) — and these five inline `content=` tooltips bypass lib/metricGlossary.ts. Internal jargon: app/stock/[ticker]/page.tsx:699 "Codex-style allocator checklists"; components/stock/quantlab/tabs/FrameworksTab.tsx:13 "distilled from your QUANTAN Investment Codex (pillars / sprints)"; app/backtest/page.tsx:181 "Regime SSOT (200SMA zones)". LiveSignalsPanel regime copy (W17). DarkPoolPanel ACCUMULATION/DISTRIBUTION label is Q-089 territory.
- W21 metricGlossary is mostly unwired: 48 keys (lib/metricGlossary.ts) incl. sharpe, sortino, winRate, profitFactor, maxDrawdown, excessVsBuyHold, annualizedReturn, rsi, atrPct, confidence, dipSignal, ma200Zone; only 7 files consume it (InstrumentTable, TradeLog, FlowScanner, GexChart, OptionsChainTable, sector page, MetricTooltip). Unwired surfaces that show exactly those metrics: components/backtest/KeyMetricsStrip.tsx, AnalysisTab.tsx, LiveSignalsPanel.tsx, PeriodSplitPanel.tsx, components/crypto/BtcQuantLab.tsx, app/ma-deviation/page.tsx, components/stock/quantlab/tabs/*.
- W22 Test gaps (component never imported by any test, measured by script diag-ux/untested.sh): DataFreshnessIndicator, MarketStatus, MetricTooltip, SectorHeatmap (the live double-minus would have been caught), BacktestMetricCard, EquityCurveChart, BtcHeader (W18), BtcTabBar, BtcChartPanel, FlowScanner, GexChart, MaxPainGauge, OptionsChainTable, IndicatorPanel, SessionMoveCard, WatchlistButton, Breadcrumbs, KeyboardShortcuts, ErrorToastList, PanelSpinner, ChartErrorBoundary, CryptoChartBoundary, LlmDeployAssistant. Pages with no page-level render test: /heatmap, /ma-deviation, /commodities, /crypto/btc, /briefs, /briefs/sector/[sector], /portfolio, /portfolio/factor-attribution, /risk/scenarios (only /, /desk, /backtest, /sector, /stock are imported by tests).
- W23 /heatmap (app/heatmap/page.tsx): the only time shown is OUR poll clock ("Poll · <LocalTime>", :94; copy at :90 admits it) although every quote carries `quoteTime` (declared :15, never read); no DataFreshnessIndicator, no session state — on a weekend it shows Friday's moves with a fresh-looking poll time, and on phone the header MarketStatus is hidden (W3). Legend reads "Bearish … Bullish" (:145,:152) for a one-session change (sentiment wording; should be Down/Up). A measured 0.00% is painted green (`>= 0` → bg-green-900, :74). Formatting bypasses lib/format (:132). Own setInterval+fetch of /api/prices (:28-63) instead of the shared useLivePrices/SSE path. Sector name `text-xs text-white/70` on bg-green-600 computes ≈2.3:1 and on bg-red-600 ≈3.0:1 (my arithmetic; needs axe confirmation) — opacity, not palette, so fixable without the owner gate.
- W24 (generalises W12) Freshness badge fed OUR compute clock with live-quote thresholds on derived artifacts, three sites: app/backtest/page.tsx header (quoteTime=_cachedAt, TTL 1h), app/ma-deviation/page.tsx:251-255 (`quoteTime={data._cachedAt ?? Date.parse(data.computedAt)}`, TTL 5 min, data are DAILY bars), components/backtest/LiveSignalsPanel.tsx:246-248 (_cachedAt, TTL 60 s). None passes `calendar`, so default 'always-open' applies: each shows green pulsing "Live" just after compute and red "Stale — refresh" after 120 s, regardless of the age of the underlying vendor bars (the number a user needs). Fix in the shared primitive: an `artifact` mode (label "Computed <age> ago", stale only past a caller-supplied TTL, never "Live"), and pass the newest underlying bar date as the data age.
- W25 Compact freshness badge is colour-only: `compact` suppresses the text (DataFreshnessIndicator.tsx `{!compact && …}`), leaving an 8 px dot (w-2 h-2) as the only visible state; used at app/sector/[slug]/page.tsx:332 (the sector quote's ONLY freshness cue), components/crypto/BtcQuantLab.tsx:323 and components/crypto/LiquidationsPanel.tsx:53 (cached = amber dot). Sighted users must decode amber/grey/red/green dots (WCAG 1.4.1); state is reachable only via title (hover, not touch) or aria-label. Fix: compact keeps a 1-word text ("Cached", "Stale 3m", "Closed").
- W26 KLineChart legend advertises markers that no longer exist: components/KLineChart.tsx:422-429 renders "● Dark Pool" and "▲ News" legend chips, but zero marker code remains (grep setMarkers/createSeriesMarkers/darkPool/newsMarker in KLineChart.tsx, hooks/useKLineChart.ts, klineTypes.ts → none; Q-096 removed them). The legend is `absolute … left-3 right-3 z-10 … max-h-[min(40vh,220px)]` (:366) over a chart whose height is 280–420 px (hooks/useKLineChart.ts:380-384; 220–320 with RSI), so on a 375×812 phone it can cover up to ~half the canvas — the render-notes overlay defect — and two of its chips explain nothing. Same stale-caption class as Q-089's sector caption, different file. Fix: delete the two chips; below `sm` render the legend statically above the canvas. Chart text alternative exists (role=img + summary aria-label, :434-449) — OK.
- W27 /sector explainer above data: app/sector/[slug]/page.tsx mounts DashboardGuide at :342, before the tablist (:404) and chart panel (:456). DashboardGuide (components/DashboardGuide.tsx) starts OPEN on ≥640px and renders open during SSR/before hydration on every viewport (`isOpen = hydrated ? open : true`) → on phones it renders expanded then collapses after hydration (layout shift; UNVERIFIED CLS). Its `<h2>` sits inside a `<button>` (invalid content model; may drop out of heading navigation). Q-160 moved the desk guide to the page bottom — apply the same on /sector, or default collapsed.
- W28 /commodities (app/commodities/page.tsx): same pattern as /heatmap — own setInterval fetch of /api/prices every 20 s (:30-67), time shown is our poll clock ("Last update <LocalTime>", :91), vendor quoteTime unused, no DataFreshnessIndicator / session state. Table (:124-175): 8 columns, th without scope, no caption, "Open →" link text repeated per row with no ticker in its accessible name (WCAG 2.4.4), no sticky action column (the desk fixed exactly this in Q-115) → Chart link likely off-screen at 375 (UNVERIFIED; render notes did not measure this page). Measured volume 0 renders "—" (`q && q.volume`, :163; Q-160 fixed the same on desk). Price via `toFixed` not formatCurrency (:155). The desk already shows the same commodity proxies in a different table — two implementations of one quote table.
- W29 /portfolio reads a schema that no longer exists: app/portfolio/page.tsx casts `JSON.parse(...) as PortfolioBacktestJson` (no zod; HOUSE STYLE requires boundary validation) and reads `ranking`/`computedAt`; scripts/portfolio-backtest-results.json (136 KB, v2.0-q076) has top-level keys timestamp, version, protocol, selectedConfig, oosValidation, isRanking, … — no `ranking`, no `computedAt`. So the page ALWAYS takes the empty branch and tells end users to "Run `npm run portfolio:backtest` to populate metrics" — a developer instruction, and a false MISSING (the data exist). Do not "fix" by rendering `isRanking[0]` as "Best config / Win rate" (the old tiles: in-sample best-of-grid, green win rate, no n/window — I5); the honest render is the pre-registered OOS validation (`oosValidation`) with its window and n, or a refusal like /portfolio/factor-attribution. Needs quant sign-off. Whether prod even bundles scripts/*.json for readFileSync is UNVERIFIED.
- W30 Nested <main> landmarks: app/layout.tsx already wraps every route in `<main id="main-content">`; app/portfolio/page.tsx, app/portfolio/factor-attribution/page.tsx and app/risk/scenarios/page.tsx each render a second `<main>` inside it (axe landmark-main-is-top-level / landmark-no-duplicate-main). /risk/scenarios also: developer copy "wire live positions in Phase 16" in user text, unformatted P&L (`toFixed(0)`, no currency/sign), th without scope, and a wholesale 'use client' page that computes a static table (could be a server component). /portfolio/factor-attribution is otherwise a model refusal page (only nit: it shows end users "design invariant I8" and a source path).
