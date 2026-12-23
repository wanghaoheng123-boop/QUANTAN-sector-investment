# Progress: codebase audit and fixes (owner request, 2026-12-23)

**Goal (owner):** good code is the easy path and common mistakes are caught automatically; behaviour stays the same
unless the owner approves a change. Never merge, deploy, force-push or change repository settings.

**Top 5 (owner approved 1, then 2 starting with prices and the stream routes):**
1. CI runs the build and `main` is protected. 2. One checked entry point for Yahoo data. 3. One shared refresh hook with
vendor time as its own type. 4. One copy of each formula. 5. Delete dead code, add free guards.

## Item 1: done, in review
- #279 CI `build` job. #280 the weekly bot lands through CI (`scripts/ci/land-through-ci.sh main`).
- Proven on real GitHub, including a classic protected scratch branch (any source, and GitHub Actions as source). All
  scratch branches and the temporary rule are removed. A ruleset is not tested.
- Owner: merge #279, #280, then add a classic rule on `main` (settings in #280).

## Item 2, step 1: draft #281 (branch feat/q185-yahoo-quote-boundary)
- `lib/data/yahooQuotes.ts` reads quotes for /api/prices, /api/stream, /api/stream/[ticker]; ESLint bans other imports.
- Live bug fixed: `?tickers=AAPL,BRK.B` answered 500 in production for both tickers.
- Independent review (2026-12-23) of #280 and #281: 19 findings, 18 confirmed, all LOW, fixed (549a61f, ceef188, 13190dc)
  or corrected in the PR text. Squash #281 with the PR body: two commit messages are inaccurate.
- Follow-up: pages do not show `unpriced`, so a partly bad answer shows dashes with no notice.

## Next
- Item 2, step 2: the 13 files listed in `eslint.config.mjs` (YAHOO_NOT_MOVED_YET), avoiding files in open PRs.
- Found, not fixed: the site asks Yahoo for `BRK.B` (Yahoo uses `BRK-B`), so that page is dead; the library stays broken
  after one failed first handshake (getCrumbClear recovers it; offline only); nobody reads the multi-ticker stream's
  `degraded` event, so an outage can read MARKET CLOSED; a missing percent is computed on today's price, not the prior
  close; NEXTAUTH_SECRET is unset in production (owner).

## Optimisation queue (runs beside the audit)
- #282 Q-172 published. Q-190 filed. Next unblocked: Q-176, Q-177, Q-178, Q-183. Q-169 overlaps audit item 3.
- Done as a draft: Q-176 + Q-177, #283 (stacked on #276). Needs the owner's Q-083 decision. Accountant gate
  recorded: remove the composite, labels and pillar (recommended), or keep and rename. Q-191 to Q-194 filed.
- In progress: Q-186 on fix/q186-share-class-symbol (stacked on #281), built and checked live (3d5786b, pushed, no PR). Rule measured live 2026-12-23: a US
  share class is priced only with a hyphen (BRK-B, BF-B, HEI-A, MOG-A, LEN-B, UHAL-B, GEF-B); .L .F .T .V are exchanges and
  are priced only with the dot. Next: independent review after the usage reset, then a draft PR. Q-195 (all prices shown as dollars) and Q-196 filed.
- 2026-12-23: Q-186 reviewed (8 low findings, all fixed) and opened as draft PR #284, stacked on #281. #251 also handles dotted
  tickers in the dark-pool route: 6 expectations in degradedRoutes.test.ts change for whichever lands second.
- Q-195 (price unit) built on fix/q195-price-currency, stacked on Q-186: header, chart, both streams; checked live (GBp, JPY,
  index, KWF, USD). Reviewed; draft PR #286. Left out on purpose: Quant Lab tabs (wait for the #283 decision), dark pool (#251), desk (^VIX).
- Q-199 (Quant Lab shows "[object Object]" on an outage) built on fix/q199-quantlab-error-text from main. Reviewed; draft PR #285.
- Filed: Q-197 the daily chart silently drops the newest session after the close (Yahoo sends it with empty prices; seen on
  AAPL, header down 0.14%, chart up 1.26%); Q-198 every stock page uses New York hours (Toyota reads CLOSED while Tokyo trades).
- Q-197 (daily chart a day behind after the close) is draft PR #287, stacked on #286; reviewed, seven of eight low findings fixed, one moved to Q-200.
  Before merge: compare the completed US closes with what Yahoo publishes later. Q-200 and Q-201 filed. Then Q-198.
- Combined copy of 22 of the 26 open PRs plus #286, 2026-12-23: type check passes; 6 of 4,272 tests fail, all in #251's
  degradedRoutes.test.ts and already described in #284.
- 2026-12-23: Q-198 (own market hours) is draft PR #288, Q-201 (last session on the board and the ranking) is draft PR #289. Three
  reviewers in all; the last fix on each has only my own checks. Q-203 is built (fix/q203-quant-lab-sessions), in review, stacked on
  Q-201. Q-204 (badges judge compute time) and Q-205 (lag-adjusted beta) filed.
- 2026-12-23: Q-206 (dividend yield 100 times too high, live in production) is draft PR #290, independent of all others. Q-207 filed.

## Q-203: fix list after two reviews (2026-12-23 09:40 UTC), branch fix/q203-quant-lab-sessions, head e161af0
1. `running`: Yahoo's regular.end is up to 66 minutes early (Sao Paulo, Mexico, Buenos Aires; Seoul 30) and prices come up to 20
   minutes late. A day counts as finished two hours after regular.end. A candle later than the period's day is running.
2. Pivots carry and print the day they come from. Without `timing` there are none.
3. CURRENCY is refused: Yahoo's daily currency close is the price at the start of its row. The reason states the rule (Americas
   and crypto) and is given only when there are shared days. The time-zone rule stays.
4. Tests for the surviving sabotages: hook and tab with a refused beta, route with a clock and a trading period.
5. Not here: excess returns mix currencies (Q-208).
Then: one reviewer for this delta and for 23d7679..28645b2 (#288) and 56ea89f..2b5ddcd (#289); rebuild; pages; draft PR.
#287 and #289 say Yahoo empties the previous row "for a few minutes" after the open. At 08:32 UTC 19 of 20 closes were empty, at
09:01 15. Check usopen.log at 14:31 to 15:15 UTC and correct both texts.
