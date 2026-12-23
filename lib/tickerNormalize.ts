import { normalizeTicker } from '@/lib/api/sanitize'
import { canonicalSecurityId } from '@/lib/data/securityId'

/**
 * The one spelling the site shows for a security: BRK.B for BRK.B and BRK-B.
 *
 * The dot is used only when it still asks Yahoo for the same symbol. MKC.V would
 * ask for a Toronto Venture listing, so MKC-V stays MKC-V.
 */
export function displayTicker(raw: string): string {
  const t = raw.trim().toUpperCase()
  const id = canonicalSecurityId(t)
  return id !== null && normalizeTicker(id) === normalizeTicker(t) ? id : t
}

/**
 * Lightweight, permissive ticker canonicalization for local-state callers
 * (watchlist, recent searches) that must NOT reject user-saved tickers.
 *
 * Phase 14 wave 24 rename — was `normalizeTicker`, which collided in name
 * with the strict char-whitelisted version in `lib/api/sanitize.ts`. Two
 * functions sharing the same name but very different rejection semantics is
 * an SSOT footgun; this one now has a distinct name (`canonicalizeTickerCase`)
 * so the import site is unambiguous.
 *
 * - This function only applies `displayTicker` and fixes the VIX prefix.
 * - For ANY API input from a request body / URL, use the strict
 *   `normalizeTicker` from `@/lib/api/sanitize`.
 */
export function canonicalizeTickerCase(ticker: string): string {
  const s = displayTicker(ticker)
  if (s === 'VIX' || s === '^VIX') return '^VIX'
  return s
}
