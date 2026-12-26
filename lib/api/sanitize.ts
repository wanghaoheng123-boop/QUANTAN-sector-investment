/**
 * Shared API helpers — Phase 13 S2.
 *
 * Centralizes patterns previously duplicated across multiple route handlers:
 *   - sanitizeError: production-safe error message (CWE-209)
 *   - normalizeTicker: US-index-aware ticker normalization
 *   - num: number-or-zero coercion that rejects non-finite values
 *
 * Each helper closes a finding from the Phase 13 S1 audit:
 *   F4.6 (num)            — fallback to 0 only on non-finite input.
 *   F4.8 (sanitizeError)  — strip stack traces / paths in production responses.
 *   F4.10 (normalizeTicker) — full US-index whitelist, not just VIX.
 *   F7.3                   — strict ticker character whitelist.
 */

/**
 * Yahoo expects `^`-prefixed symbols for US indices. Users frequently send
 * the plain form (`VIX`, `DJI`). This whitelist contains the indices we
 * support.
 */
const US_INDEX_SYMBOLS: ReadonlySet<string> = new Set([
  'VIX', 'GSPC', 'DJI', 'IXIC', 'NDX', 'TNX', 'IRX', 'TYX', 'RUT', 'SPX',
])

/**
 * A dot and one letter is an exchange for these four (Frankfurt, London, Tokyo,
 * Toronto Venture) and a US share class for any other, which Yahoo spells with a
 * hyphen. Measured 2026-12-23: BRK.A, BRK.B, HEI.A and MOG.A had no price, BF.B
 * and LEN.B no row, and every hyphen form was priced; VOD.L, BMW.F and 7203.T
 * were priced and their hyphen forms had no row.
 *
 * Cannot tell a US class on one of the four letters (MKC.V) from the exchange:
 * it keeps the dot.
 */
const YAHOO_EXCHANGE_LETTERS = 'FLTV'
const DOTTED_SHARE_CLASS = new RegExp(`^([A-Z]+)\\.(?![${YAHOO_EXCHANGE_LETTERS}])([A-Z])$`)

/**
 * Strict allowable ticker character set. Phase 13 F7.3 (Security): defense
 * against attempts to embed URL parameters or paths in the ticker token.
 *   AAPL, BRK-B, BRK.B, 9988.HK, GC=F, ^VIX, ^GSPC
 *
 * R4-M-2 (Phase 14 S1): explicit support for crypto pair tickers like BTC-USDT.
 * The first character class covers standard symbols (letters, digits, dot, equals);
 * the optional (-[A-Z0-9]{1,10}) suffix captures crypto BASE-QUOTE pairs such as
 * BTC-USDT and ETH-USD without opening the character whitelist to arbitrary input.
 * An exchange may follow it: TECK-B.TO, VOLV-B.ST, DX-Y.NYB.
 */
const TICKER_REGEX = /^\^?[A-Z0-9][A-Z0-9.=]{0,14}(-[A-Z0-9]{1,10}(\.[A-Z]{1,3})?)?$/

/**
 * A longer name on a named exchange, or one with & or _ inside it: M&M.NS,
 * J&KBANK.BO, NIFTY_FIN_SERVICE.NS. Yahoo priced them on 2026-12-26.
 *
 * & separates parameters in an address, so it is accepted only between letters
 * or digits, and only with an ending of one to three letters: AT&T and AAPL&X=1
 * stay refused. The ending is not checked against a list: AT&T.COM passes.
 */
const NAME_ON_EXCHANGE = /^(?=.{1,24}$)[A-Z0-9]+([&_][A-Z0-9]+)*\.[A-Z]{1,3}$/

/**
 * Normalize a single ticker token from a user-supplied string to the spelling
 * Yahoo uses (^VIX, BRK-B). Returns null if the input fails validation.
 *
 * Phase 14 wave 7: `decodeURIComponent` throws `URIError` on malformed
 * escapes (e.g., `%G1`, lone `%`). Previously this propagated up to the
 * route handler and surfaced as a 500 instead of the intended 400
 * `invalid_ticker` envelope. We now catch and return null so the calling
 * route's standard "invalid ticker" path fires correctly.
 */
export function normalizeTicker(raw: string): string | null {
  if (typeof raw !== 'string') return null
  let decoded: string
  try {
    decoded = decodeURIComponent(raw.trim())
  } catch {
    // Malformed URI escape → treat as invalid ticker.
    return null
  }
  const u = decoded.toUpperCase()
  if (!u) return null
  // Already prefixed with ^ — pass through if valid.
  if (u.startsWith('^')) return TICKER_REGEX.test(u) ? u : null
  // Known plain index → prepend ^ for Yahoo compatibility.
  const candidate = US_INDEX_SYMBOLS.has(u) ? `^${u}` : u
  if (TICKER_REGEX.test(candidate)) return candidate.replace(DOTTED_SHARE_CLASS, '$1-$2')
  return NAME_ON_EXCHANGE.test(candidate) ? candidate : null
}

/**
 * Number-or-zero coercion. Returns 0 for non-finite inputs.
 * Use this instead of `value || 0` so that a legitimate 0 isn't conflated
 * with `undefined` / `null` / `NaN`.
 */
export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

/**
 * Production-safe error message for inclusion in API error responses.
 * - In production: returns `undefined` so the route's standard error envelope
 *   ships without leaking stack traces, file paths, or upstream URLs (CWE-209).
 * - In development: returns `error.message` for diagnosability.
 *
 * Server-side logs should still record the full error separately.
 */
export function sanitizeError(error: unknown): string | undefined {
  if (process.env.NODE_ENV === 'production') return undefined
  if (error instanceof Error) return error.message
  return String(error)
}
