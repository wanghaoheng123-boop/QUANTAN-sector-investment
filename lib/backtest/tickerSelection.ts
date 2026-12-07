/**
 * Which tickers in a /backtest filter selection the response has no row for
 * (Q-168, diag-ux UX-2).
 *
 * `/api/backtest?tickers=…` drops a token it cannot normalise, or that names
 * no instrument in the universe, without saying so — a typo'd ticker made the
 * page filter silently to fewer rows or to "No portfolio figures". The route
 * does not emit `unmatchedTickers` (only `/api/backtest/live` does), so the
 * page derives it from what it SENT and what came BACK: every instrument the
 * filter matched is in the response's `instruments` list, with `candles: 0`
 * when it has no data, so a selected token absent from that list matched
 * nothing.
 *
 * Identity goes through the same two functions, in the same order, as the
 * route's filter (`normalizeTicker`, then `canonicalSecurityId` — the I6 SSOT),
 * so `BRK-B` matches the universe's `BRK.B` here exactly as it does there. The
 * route's FIRST step — splitting the parameter on commas — is the caller's:
 * each element of `selected` must already be one token (the page splits an
 * entry on commas and whitespace before it becomes a pill).
 *
 * Known gap: the route keeps only the first 100 tokens (MAX_FILTER_TICKERS);
 * a valid ticker past that cap would be reported here as not in the universe.
 */
import { normalizeTicker } from '@/lib/api/sanitize'
import { canonicalSecurityId } from '@/lib/data/securityId'

function canonical(raw: string): string | null {
  const n = normalizeTicker(raw)
  return n == null ? null : canonicalSecurityId(n)
}

/** Selected tokens with no row in `returned`, in selection order. Pure. */
export function unmatchedSelection(
  selected: readonly string[],
  returned: readonly { ticker: string }[],
): string[] {
  const present = new Set<string>()
  for (const r of returned) present.add(canonicalSecurityId(r.ticker) ?? r.ticker.toUpperCase())
  return selected.filter((token) => {
    const id = canonical(token)
    return id == null || !present.has(id)
  })
}
