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
- In progress: Q-176 + Q-177 on fix/q176-pe-inputs (stacked on #276, pushed at 86fea54, no PR yet). Finding on 34 live
  tickers, counts only: forward EPS x P/E equalled the price, so 21 of 25 companies with both estimates showed the
  current price as fair value. Averaging the DCF and the analyst target instead would label 15 of 32 companies "Above
  sell-zone", so the agent was sent back: when the two point opposite ways, refuse the composite and say so.
  Then: independent review, check in the running app, draft PR. Needs the owner's Q-083 decision before merging.
- To file: the default DCF base case is far below the price for most large companies (2% to 81% of it in 21 of 25).
