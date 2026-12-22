# Diagnosis — options and volatility maths (derivatives specialist, Opus 5.5)

Read copy: HEAD `a63199e`. Evidence: `evidence/deriv-demo{1,2,3}.ts.txt` and their `.out`, run with
`npx tsx --tsconfig tsconfig.json` against the real lib code. The subagent cannot write report files; the manager
transcribed this from its final message (condensed; every file:line, number and acceptance criterion preserved).

## 1. Findings

### DV-1 · Unusual-flow "sentiment" is miscoded and unsupportable on this data · HIGH · LIVE (/stock/[ticker] Options → FlowScanner) · regulatory
`lib/options/flow.ts:66-71` says "98% of the spread"; `:142` tests `lastPrice >= ask * 0.98` (98% of the ask PRICE),
so the threshold's position in the spread depends on price level (1.00/1.10 → 22% of spread; 2.40/2.50 → 50%;
0.05/0.10 → 4%; 10.0/10.4 → 52%). Everything not "near ask" is labelled a sale: call → BEARISH, put → BULLISH
(`:146-150`); no mid/unclassified bucket. demo1 §C: mid-filled call print (3000) and put print (1000) at 1.05 inside
1.00/1.10 → "Overall flow sentiment: BEARISH" on a call-heavy day; OI=0 call → BEARISH with Vol/OI 9999. The whole
day's cumulative volume is classified from one `lastPrice` against a 15-minute-delayed quote; `lastTradeDate` is
never read; opening vs closing is unknowable; Yahoo carries no trade side. Glossary `lib/metricGlossary.ts:327-338`
says ">2× flagged" (code: 3× + 500-contract floor, `flow.ts:33,63`), "high-conviction directional flow", "confirms or
contradicts your directional thesis". Fix: remove per-row and aggregate BULLISH/BEARISH; keep the screen as a fact
("volume ≥ 3× prior-day OI and ≥ 500 contracts"); if a side is ever shown, three-state quote rule with an
UNCLASSIFIED bucket (Lee & Ready 1991; Ellis, Michaely & O'Hara 2000), only when `lastTradeDate` is inside the quote
window, never extrapolated to the day's volume. Files: `lib/options/flow.ts`, `components/options/FlowScanner.tsx`,
glossary `volumeToOI`, `flowSentiment`. S. Removal ships now; replacement wording → Q-083.

### DV-2 · Time to expiry runs to 00:00 UTC on expiry day, not the 16:00 ET cutoff · HIGH · LIVE (/api/options/[ticker], Options tab)
`lib/options/chain.ts:136` `T = (expiration − now)/365d`; its own comments (`:155`, `:250`) say Yahoo `expiration` is
00:00 UTC of the expiry date. The picker `blockIsTradable` (`:260-266`) uses the same T. demo1 §A (Friday expiry,
S=K=200, σ=30%): Mon 15:00Z T 81h vs 102h true, ATM gamma ×1.12, Δ(K=205) 0.204 vs 0.232; Thu 15:00Z 9h vs 30h,
×1.83, 0.005 vs 0.082; Thu 20:30Z 3.5h vs 24.5h, ×2.65, 0.000 vs 0.062; Thu 23:30Z 0.5h vs 21.5h — the picker DROPS
Friday's expiry and shows next week. Same-day expiries are excluded all session; for daily-expiry ETFs today's
contracts never appear. The `:243-247` comment ("ONLY shifts the chain on Fridays POST-expiration") is false.
Affects the Δ column, every GEX bar, the flip, the chosen expiry; theta/vega in the public JSON inflated likewise.
Independently, Greeks reuse Yahoo's `impliedVolatility` (`chain.ts:137`), solved under Yahoo's unknown T, r, q — the
price pins σ²T, so Yahoo σ with our T is inconsistent either way. Fix: expiry instant = expiry date 16:00
America/New_York (DST-aware, not hard-coded 21:00Z); ACT/365 to that instant; solve IV locally from the mid (needs
DV-9) with the same T, r, q; IV null with reason `no_two_sided_quote` when bid/ask are 0 or the market is closed
(Hull 2017 §15, §19; OCC expiration rules). Files: `lib/options/chain.ts`, `lib/options/greeks.ts`. M. Not gated.
NOTE: `chain.ts` is in open PR #253.

### DV-3 · GEX "Flip" is not a gamma flip; dealer assumption undisclosed and stated backwards in code · HIGH · LIVE (Options → GexChart)
`lib/options/gex.ts:151-178` reports where the cumulative per-strike GEX (low strike up) changes sign; the zero-gamma
level is the spot S′ at which Σ dealer gamma RE-EVALUATED at S′ changes sign. demo2 §F (synthetic 10-day chain,
spot 100): A — code [78.16, 106.88], true 99.75, net gamma at spot +0.23M (UI prints "Flip: $78.16"); B (A + far-OTM
put wing) — code [106.88], true 99.75 (far-wing OI moves the reported flip); C — code [85], true 103.25, net gamma
at spot −1.29M (panel shows "Flip $85" with spot above, which the glossary reads as "dealers stabilise", beside a red
negative Total GEX). `gex.ts:11-15` says dealers are "net SHORT calls … LONG puts" — the negative of the formula at
`:145`, which implements the usual long-calls/short-puts convention. No surface states the assumption: glossary
`:291-296` asserts "Net dealer gamma" as fact; legend `GexChart.tsx:220-221` "Long gamma (stabilising)". "Total GEX"
(`GexChart.tsx:73-77`) is ONE expiry (front weekly, `route.ts:52`); glossary units "$ billions" vs actual $ delta per
1% move (`gex.ts:138`); OI is prior-day; gammas inherit DV-2. `gex.ts:24` and `sentiment.ts:87` cite two different
"Krishnan" authors (both unverified). Fix: zero-gamma via Σ_i sign_i·OI_i·Γ_i(S′)·100·S′²·0.01 on a ±15% grid +
root-find, null when no crossing; aggregate all expiries or label "front expiry only"; disclose "assumes dealers long
calls / short puts; OI as of prior close"; correct `:11-15`. Files: `lib/options/gex.ts`,
`components/options/GexChart.tsx`, glossary `gex`, `gammaFlip`. M. Regime wording → Q-083; maths not gated.

### DV-4 · Placeholders render as measurements (I2) · MEDIUM-HIGH · LIVE
Missing IV or IV > 5.0 → `0` (`chain.ts:76-85`) → all-zero Greeks (`greeks.ts:152-154`) → "0.0%" IV and Δ "0.00"
(`OptionsChainTable.tsx:60-61`); demo1 §B deep-ITM call (S=200, K=150, 7d) true Δ 1.0000 renders 0.00. P/C:
`sentiment.ts:35,60-69` `PCR_MAX = 99` on zero call volume passes the `Number.isFinite` guard at
`app/stock/[ticker]/page.tsx:629,637` → "P/C Vol Ratio: 99.00" (the guard's comment claims it catches the sentinel).
Vol/OI: `flow.ts:98,164` ∞ → 9999; `FlowScanner.tsx:122` tests `=== Infinity` → "9999.0x". Fix: IV `number | null`,
Greeks null when σ unknown ("—"); `putCallRatio` null + reason `no_call_volume`; `volumeToOI` null when OI=0 with
`oiZero: true` ("new (OI 0)"). `lastPrice`/`strike` `?? 0` (`chain.ts:89,91`) folds into Q-156. S. Not gated.

### DV-5 · Tooltip copy gives trade instructions and unvalidated predictions · HIGH (regulatory) · LIVE
`lib/metricGlossary.ts`: `delta` (`:315-320`) "Sell 0.30Δ puts as income strategy with reasonable safety margin";
`iv` (`:309-314`) "High IV rank = sell premium; low = buy premium" (no IV rank exists); `liquidations` (`:367-372`)
"often a buy … often a sell"; `fundingRate` (`:361-366`) "fade with caution". Predictions: `maxPain` "Acts as price
magnet"; `MaxPainGauge.tsx:83-84` "Stocks sometimes gravitate toward max pain" with green/red at `:45`; `gex` "expect
compressed range / volatility expansion"; `gammaFlip` "Major regime line"; `openInterest` "watch for catalyst".
Calibration: "Delta ≈ probability of finishing ITM" (risk-neutral ITM probability is N(d2), not e^{−qT}N(d1), and it
is risk-neutral); `maxPain` definition ("most options expire worthless") ≠ what `sentiment.ts:91-194` computes
(OI-weighted minimum intrinsic payout). Fix: definitional text only; architecture guard failing on imperative trade
verbs (sell/buy/fade/short/go long) and "magnet/expect/often a" in `howToUse`, scanning rendered strings like
`skill-wording.test.ts`. S. Deletion ships; replacement → Q-083.

### DV-6 · Expiry selector offers never-fetched expiries and renders them as an empty chain · MEDIUM · LIVE
`OptionsChainTable.tsx:129-147` renders a button per `expirationDates`; the route fetches one expiry (`route.ts:52`
passes `undefined`, reads no query); the page fetches once (`page.tsx:305-310`); clicking another date filters to
nothing (`:87-94`) and the footer reads "0 calls · 0 puts" — unloaded data shown as an empty market (I2). Fix:
route accepts `?date=` (yahoo-finance2 `options(symbol,{date})`, `chain.ts:211`) and refetches on click; until then
disable unloaded expiries, "not loaded". S–M. Not gated.

### DV-7 · BTC funding labels calibrated at the null · MEDIUM · LIVE (BtcQuantLab Funding/Analysis) · regulatory
`lib/quant/fundingConstants.ts:7` `PERP_FUNDING_MODERATE_ABS = 0.0001` (0.01%/interval) called "meaningful"; under
the standard USDT-perp formula F = P + clamp(I − P, ±0.05%) with I = 0.01% per 8h, a neutral market prints exactly
0.0001 (exchange spec not fetched — unverified in-repo). `lib/crypto.ts:170` strict `>` → 0.000101 "Elevated (longs
pay)" BEARISH (`BtcQuantLab.tsx:242-249`); thresholds symmetric about 0 though neutral is +0.01%. Glossary calls
positive funding "bullish positioning" while the badge says BEARISH (unnamed contrarian reading); constants cite
Binance, feed is Bybit (`app/api/crypto/btc/metrics/route.ts:113`); "(8h)" hard-coded (`BtcQuantLab.tsx:336`). Fix:
raw rate + deviation from 0.01% + annualised carry rate × (24/intervalHours) × 365 with `fundingInterval` from Bybit
instruments-info; drop BULLISH/BEARISH; any "extreme" flag from a measured trailing distribution; same in
`lib/quant/btc-indicators.ts:283-297`. S–M. Labels removal not gated; directional label → Q-083. NOTE:
`BtcQuantLab.tsx` and `btc-indicators.ts` are in open PR #249.

### DV-8 · Risk-free rate has no provenance; cold instance prices at 5.25% · LOW now, MEDIUM after DV-6 · LIVE
Front-expiry → DGS3MO with fallback `OPTIONS_RFR_ANNUAL = 0.0525` (`lib/quant/constants.ts:78`,
`riskFreeRate.ts:41-46`). `workspace/VERCEL_OPERATIONS.md:313,327` records `QUANTAN_FRED_PREWARM=1` NOT set
(undated; live env UNVERIFIED); the prewarm (`riskFreeRate.ts:161-163`) is fire-and-forget so a cold request uses the
fallback; failure caches the fallback 24h as FRED (`:126-128`); bare number; `val > 0` rejects 0.00%; fallback curve
inverted (5.25% ≤90d, 4.5% 91–365d). Sensitivity per 150bp (demo1 §E, ATM, σ 30%): 7d ΔΔ +0.0028 / +$0.03; 90d
+0.0098 / +$0.37; 365d +0.019 / +$1.43; 730d +0.026 / +$2.74; theta ≈ $0.004/day. Immaterial on today's
front-week-only surface, material at 1–2 years. Fix: `getRiskFreeRate(tenorDays): Promise<{rate,
source:'fred'|'fallback', asOf}>`; never cache fallback as FRED (or short TTL under `source:'fallback'`); accept 0;
the route awaits once per request and the payload carries `rateSource`/`rateAsOf`; optional ln(1+y) conversion
(~8bp at 4%). S. Merge with the risk specialist's RP-9.

### DV-9 · IV solver returns its seed or fails on identifiable contracts · MEDIUM · LATENT (prerequisite for DV-2)
Zero production callers of `impliedVolatility`/`blackScholesPrice`. `greeks.ts:256` checks price tolerance BEFORE
the vega guard (`:262`); deep-ITM near-zero-vega contracts already price within 1e-4 at the 0.30 seed → returns
0.3000 (demo3: true 15% or 80% → 0.3000 on 14 deep-ITM cases; worst error exactly 50 vol points). The
Brenner–Subrahmanyam seed applied when |ln(S/K)| < 0.05 (`:239-246`) gives a near-zero seed on an OTM strike with
vega 0 → null (demo3: σ 15%, 30d, K=105, $0.33, vega $0.067/pt → null). American deep-ITM put at intrinsic (S=100,
K=130, 30d, $30.00 above the European floor 29.57) → 56% IV. Cent-rounded cheap OTM errors of 13–42 vol points
(demo2 §H) are tick discretisation and should be reported as unidentifiable. Fix: converge in σ (|Δσ| < 1e-6);
Brent/bisection on [1e-4, 5] when Newton leaves the bracket or vega < ε; null `unidentifiable` when ½tick/vega > 1
vol point; solve from OTM quotes only (CBOE VIX white paper) or de-Americanize with CRR (1979) or Barone-Adesi–Whaley
(1987). M.

### DV-10 · Undisclosed European/dividend assumptions; fabricated 0.22 volatility · LOW-MEDIUM · LIVE
(a) `route.ts:42-50` bare `catch {}` sets q=0 silently; the payload never states q, its source, or that the model is
European BSM on American single-stock options; q is trailing yield applied continuously. Fix: log; emit
`pricingModel: {exercise:'european-approx', q, qSource}`; one-line disclosure. (b) `lib/quant/volatility.ts:23`
returns constant 0.22 for < 8 closes; the fundamentals route maps a failed chart fetch to `closes = []`
(`app/api/fundamentals/[ticker]/route.ts:85-95`); `buildFundamentalsPayload.ts:334` feeds 0.22 into
`computeAdaptiveBands`, which sizes the user-visible buy/sell zones — a failed fetch produces zones on a made-up
volatility. Fix: return null and refuse the bands (accountant/valuation owner).

## 2. Sound
BSM Greeks vs finite differences (demo2 §G; S=100, K=105, T=0.25, r=4%, σ=30%, q=2%): delta, gamma, vega/pt, rho/1pp
match to 1e-5; theta/calendar day matches a one-day FD to 0.3%; signs correct; put–call parity residual 7e-15;
comment units match code (`greeks.ts:179,183,189`). `normalCdf` A&S 26.2.17 saturating at |x| ≥ 8. T ≤ 0 and σ ≤ 0
branches distinct and reachable. Max-pain algorithm (`sentiment.ts:91-194`) correct (only wording wrong). GEX
arithmetic and the flip-line pixel placement (`GexChart.tsx:178-215`) internally consistent. GARCH/HMM fallbacks
honest (`model:'EWMA(0.94)'`, `source:'ewma-fallback'`, `probabilities:null`, `degraded`); 365 crypto / 252
equities via `tradingDaysPerYear`; API-only. `annualizedVolFromCloses` log returns, sample variance, √252. The options
panel now renders the vendor delay (`page.tsx:564-569` reads `dataProvenance.delayedMinutes`) — the "no rendering
consumer" part of Q-101/Q-114 appears closed for this route.

## 3. Proposed packages (disjoint)
- **WP-A options maths + provenance** (DV-2, DV-4 chain/Greeks, DV-6, DV-8, DV-9, DV-10a): `lib/options/greeks.ts`,
  `lib/options/chain.ts`, `app/api/options/[ticker]/route.ts`, `lib/quant/riskFreeRate.ts`, `lib/quant/constants.ts`,
  `components/options/OptionsChainTable.tsx`, `app/stock/[ticker]/page.tsx` (options fetch only), tests. Acceptance:
  (1) fake clock Thu 23:30Z with expiration Fri 00:00Z → that Friday chosen, T ≈ 21.5h (today next week, 0.5h), under
  EDT and EST; (2) ATM gamma at Thu 15:00Z equals BS at T = 30h within 1e-9; (3) IV round-trip σ 0.15, K=105, 30d ≈
  0.15 (today null); (4) deep-ITM zero-vega → null (today 0.30); (5) missing IV → Greeks null and "—" (today "0.0%" /
  "0.00"); (6) rejected fetch → `{source:'fallback'}`, next call retries, 0.00 accepted; (7) route honours `?date=`,
  clicking an unloaded expiry fetches.
- **WP-B options interpretation** (DV-1, DV-3, DV-4 sentinels): `lib/options/gex.ts`, `flow.ts`, `sentiment.ts`,
  `components/options/GexChart.tsx`, `FlowScanner.tsx`, `MaxPainGauge.tsx`, tests. Acceptance: demo2 C →
  `zeroGammaLevel ≈ 103.25` (±0.5) and side agrees with net gamma sign (today 85); scenario B moves the level < 0.5;
  demo1 §C fixture yields no BULLISH/BEARISH (today BEARISH); `putCallRatio` null on zero call volume (today 99);
  Vol/OI null on OI=0; GexChart shows "front expiry only" and the dealer assumption.
- **WP-C copy + BTC funding** (DV-5, DV-7): `lib/metricGlossary.ts` (options/crypto keys), `fundingConstants.ts`,
  `lib/crypto.ts`, `btc-indicators.ts:283-297`, `BtcQuantLab.tsx`, `app/api/crypto/btc/metrics/route.ts`, new
  `__tests__/architecture/trade-instruction-wording.test.ts`. Acceptance: guard fails on today's `delta`/`iv`/
  `liquidations`/`fundingRate`/`maxPain` text and on a re-added "Sell 0.30Δ puts" mutation, passes after rewrite;
  `interpretFundingRate(0.0001)` and `(0.000101)` non-directional (today 0.000101 → BEARISH); interval from payload.

## 4. Owner questions
1. Is `QUANTAN_FRED_PREWARM=1` set in production? Update/remove the 5.25% fallback in favour of refusing to price?
2. Drop flow BULLISH/BEARISH outright, or keep a side column only for in-window prints? Funding card directional label (Q-083)?
3. GEX / max pain / P-C across all expiries (more vendor calls, I8) or front expiry and say so?
4. Accept a disclosed European approximation for American single-stock options, or fund a binomial/BAW pricer?
