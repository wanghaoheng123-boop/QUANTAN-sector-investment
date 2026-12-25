/**
 * How long each backtest route keeps serving one computed response — the
 * refresh window its freshness badge is judged against (Q-168, ledger
 * Q161-R3).
 *
 * The badges on /backtest and in LiveSignalsPanel were fed our own compute
 * clock in QUOTE mode, so they read green "Live" for ~10 s after a compute and
 * then a red "Stale" that no refresh could clear inside the route's TTL. These
 * are derived artifacts, so they use `mode="artifact"` with these windows.
 *
 * The values are the routes' `CACHE_TTL_MS`. A client component cannot import
 * a route module (it is server code, and Next.js rejects non-handler exports
 * from route files), so they are restated here and
 * `__tests__/backtest/responseTtl.test.ts` reads both route sources and fails
 * if either drifts.
 */

/** `app/api/backtest/route.ts` CACHE_TTL_MS = 60 * 60 * 1000 (one hour). */
export const BACKTEST_RESPONSE_TTL_SEC = 3600

/** `app/api/backtest/live/route.ts` CACHE_TTL_MS = 60 * 1000 (60 seconds). */
export const LIVE_SIGNALS_RESPONSE_TTL_SEC = 60
