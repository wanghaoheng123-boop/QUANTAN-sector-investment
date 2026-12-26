import { normalizeTicker } from '@/lib/api/sanitize'
import { canonicalSecurityId } from '@/lib/data/securityId'

/**
 * The one spelling the site shows for a security: BRK.B for BRK.B and BRK-B.
 *
 * The dot is used only when it still asks Yahoo for the same symbol. MKC.V would
 * ask for a Toronto Venture listing, so MKC-V stays MKC-V.
 *
 * An address writes GC=F as GC%3DF, and lists saved before Q-196 hold it that way.
 * A link that was encoded twice holds GC%253DF. No symbol has a % of its own.
 */
export function displayTicker(raw: string): string {
  const t = decoded(decoded(raw)).trim().toUpperCase()
  const id = canonicalSecurityId(t)
  return id !== null && normalizeTicker(id) === normalizeTicker(t) ? id : t
}

function decoded(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw // a stray % is not an encoding: keep the text as it was typed
  }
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
 * - This function only applies `displayTicker` and gives a US index its caret,
 *   so GSPC and ^GSPC are one entry.
 * - For ANY API input from a request body / URL, use the strict
 *   `normalizeTicker` from `@/lib/api/sanitize`.
 */
export function canonicalizeTickerCase(ticker: string): string {
  const s = displayTicker(ticker)
  const index = `^${s}`
  return normalizeTicker(s) === index ? index : s
}
