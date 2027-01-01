import { classifyFreshness, formatAge, type FreshnessInput, type QuoteMarket } from '@/lib/data/freshness'
import { futuresRoot } from '@/lib/data/securityId'
/**
 * Safe numeric formatter — returns a placeholder for null / undefined /
 * NaN / ±Infinity instead of letting `.toFixed()` emit "NaN"/"Infinity"
 * or throwing on undefined.
 *
 * Phase 13 S2 cross-cutting Pattern 3 audit (defensive UI clamps):
 *   The codebase had local `safeToFixed` helpers in PriceTicker.tsx and
 *   ad-hoc `Number.isFinite(...) ? x.toFixed(d) : '—'` inline checks in
 *   many components. SSOT — every UI numeric render that originates
 *   from upstream data (quotes, signals, indicators) should pass through
 *   safeFixed so non-finite values render as a dash instead of breaking
 *   layout with "NaN%" / "$Infinity" / blank cells.
 *
 * Use formatCurrency / formatPercent / formatSignedNumber when the
 * specific semantic applies; use safeFixed for plain numeric display.
 */
export function safeFixed(
  value: number | null | undefined,
  digits = 2,
  fallback = '—',
): string {
  if (value == null || !Number.isFinite(value)) return fallback
  return value.toFixed(digits)
}

export function formatCurrency(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  // eslint-disable-next-line no-restricted-syntax -- the one home of "$" before a price
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

/**
 * Signed currency with thousands separators: "+$1,234" / "−$1,234" (U+2212).
 * Rounds FIRST, then picks the sign, so 0 and -0.4 both render "$0".
 * `formatCurrency` renders a negative as "$-1,234", which reads as a typo.
 */
export function formatSignedCurrency(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const r = Number(value.toFixed(digits))
  const body = Math.abs(r).toLocaleString(UI_LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  // eslint-disable-next-line no-restricted-syntax -- this file is where the sign is made
  return `${r === 0 ? '' : r < 0 ? '−' : '+'}$${body}`
}

export function formatPercent(value: number | null | undefined, digits = 2): string {
  return formatSignedPercent(value, digits).replace('+', '')
}

/** The sign, the rounding and the missing value of `formatSignedPercent`, without the percent sign. */
export function formatSignedNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const magnitude = new Intl.NumberFormat(UI_LOCALE, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Math.abs(value))
  // Every digit shown is zero → neutral, whatever the raw sign was.
  if (!/[1-9]/.test(magnitude)) return magnitude
  // eslint-disable-next-line no-restricted-syntax -- this file is where the sign is made
  return `${value < 0 ? '−' : '+'}${magnitude}`
}

/**
 * A signed percentage, with the sign owned in ONE place.
 *
 * Q-161 (diag-ux UX-6, 2026-11-19): components/backtest/SectorHeatmap.tsx
 * prefixed '−' and then printed `toFixed`, which carries its own '-', so a
 * live surface rendered "−-0.04%". A call site that has to supply a sign will
 * eventually supply a second one; this helper takes the sign away from it.
 *
 * Input is a FRACTION, like `formatPercent`: 0.05 -> "+5.00%".
 *
 * - Negatives use U+2212 MINUS SIGN, never ASCII hyphen-minus (Unicode
 *   Standard §6.2 / Unicode TR #25: U+2212 is the mathematical minus; it also
 *   has the width of '+', so signed columns align in tabular figures).
 * - Positives get exactly one '+'.
 * - ZERO IS NEUTRAL, AND "ZERO" MEANS THE DIGITS SHOWN: the sign is taken from
 *   the ROUNDED magnitude, so 0, -0 and -0.00001 all render "0.00%". A sign on a
 *   displayed zero asserts a direction the printed digits do not carry, and
 *   `(-0.001).toFixed(2)` is "-0.00". Ask for more `digits` to see the sign.
 * - null, undefined, NaN, ±Infinity, and a finite input whose percentage
 *   overflows to Infinity, render "—" (I1: no number without one).
 *
 * Digits are grouped in UI_LOCALE (en-US), so 12.345 -> "+1,234.50%".
 */
export function formatSignedPercent(value: number | null | undefined, digits = 2): string {
  // A finite fraction can still overflow when scaled: 1e307 * 100 = Infinity.
  return formatSignedPoints(value == null ? null : value * 100, digits)
}

/** `formatSignedPercent` for a figure that already counts in percent, like Yahoo's: 5 -> "+5.00%". */
export function formatSignedPoints(points: number | null | undefined, digits = 2): string {
  const text = formatSignedNumber(points, digits)
  return text === '—' ? text : `${text}%`
}

export function formatCompactNumber(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: digits,
  }).format(value)
}

/**
 * Decimals for a price: 2, and below 1 enough for four figures (0.0000031 is not "0.00").
 * Four, because US shares below $1 are quoted in hundredths of a cent (SEC Rule 612).
 * A currency pair or a future from 1 to 10 has four, as Yahoo's own `priceHint` says for 72 of 74
 * (AVA=F and LNK=F: three; 2026-12-25).
 */
export function priceDigits(price: number | null | undefined, symbol = ''): number {
  const size = Math.abs(price ?? 0)
  // 20 is the most that every engine's number formatting accepts.
  if (size > 0 && size < 1) return Math.min(3 - Math.floor(Math.log10(size)), 20)
  return size >= 1 && size < 10 && (symbol.endsWith('=X') || futuresRoot(symbol) !== null) ? 4 : 2
}

/**
 * US futures whose price is points, a percent of par, 100 less an interest rate, or a yield. Yahoo says
 * FUTURE and USD for them exactly as it does for gold (2027-01-01).
 */
const IN_POINTS = new Set<string | null>([
  // Indices: shares, sectors, commodities, houses, the dollar, and the dividends of the S&P 500
  'ES', 'NQ', 'YM', 'RTY', 'MES', 'MNQ', 'MYM', 'M2K', 'QSPX', 'QNDX', 'QDOW', 'QRTY', 'NKD', 'NIY', 'EMD', 'SMC', 'MSC', 'ESX',
  'RS1', 'RSV', 'RSG', 'BIO', 'RX', 'GD', 'SDA', 'SDI', 'MNK', 'MNI', 'TPY', 'ESG', 'AW', 'CUS', 'DX', 'XAB', 'XAE', 'XAF', 'XAI', 'XAK', 'XAP', 'XAR', 'XAU', 'XAV', 'XAY', 'XAZ',
  // US government bonds
  'ZT', 'Z3N', 'ZF', 'ZN', 'TN', 'MTN', 'ZB', 'UB', 'MWN',
  // Interest rates and yields
  'ZQ', 'SR1', 'SR3', 'ESR', 'TBF3', '2YY', '5YY', '10Y', '30Y',
])

/** True for a future whose price is no amount of money, such as `ES=F` and `ZNH27.CBT`. */
export function quotedInPoints(symbol: string): boolean {
  return IN_POINTS.has(futuresRoot(symbol))
}

/** A price with the unit it is in. `currency` null: points, or unit unknown. */
export function formatPrice(value: number | null | undefined, currency: string | null, digits = priceDigits(value)): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (currency === 'USD') return formatCurrency(value, digits)
  const n = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  // Falsy, not just null: an unvalidated payload may lack the field.
  return currency ? `${n} ${currency}` : n
}

/** Price unit to market-cap unit, where Yahoo prices in hundredths (KWF: thousandths). */
const FULL_UNIT = new Map([['GBp', 'GBP'], ['ZAc', 'ZAR'], ['ILA', 'ILS'], ['KWF', 'KWD'], ['USX', 'USD']])

/** The currency a price unit belongs to: GBP for prices in pence. Null when unknown. */
export function currencyOf(unit: string | null | undefined): string | null {
  return unit ? FULL_UNIT.get(unit) ?? unit : null
}

export function formatMarketCap(value: number, currency: string | null): string {
  const unit = currencyOf(currency)
  const n = formatCompactNumber(value)
  return unit && unit !== 'USD' ? `${n} ${unit}` : n
}

/**
 * Short freshness phrase for inline display — ONE vocabulary, shared with
 * `DataFreshnessIndicator`.
 *
 * Q-114 (2026-09-24). This used to be a SECOND, independent age-to-label
 * mapping: it called anything under 30 seconds "live" where the component's
 * classifier says 10, and it knew nothing about caching, vendor delay or the
 * market session. Two vocabularies on overlapping surfaces meant the same datum
 * could read "live" here and "Stale" three inches away. It now delegates to
 * `classifyFreshness`, so there is exactly one set of thresholds and one
 * precedence order in the codebase.
 *
 * `stamp` IS THE PART THAT MATTERS, and it is not cosmetic. Half these call
 * sites pass a VENDOR quote time and half pass OUR OWN fetch/compute time:
 *
 *   vendor : quote.quoteTime            — when the exchange/vendor stamped it
 *   ours   : data.fetchedAt, computedAt — when WE last pulled or computed
 *
 * Only the first can be called "live". Saying "live" about our own fetch
 * recency describes our clock and claims the vendor's — the exact substitution
 * Q-101 found in three files and removed. So `stamp: 'ours'` renders "just now"
 * instead: true about what it measures, and silent about what it does not.
 *
 * Callers supply their own prefix ("Quote …", "Updated: …"), so this returns
 * the phrase alone.
 */
export function formatFreshness(
  iso: string | null | undefined,
  opts: {
    /** Whose clock wrote this timestamp. Defaults to the safer reading. */
    stamp?: 'vendor' | 'ours'
    cached?: boolean
    delayedMinutes?: number | null
    calendar?: FreshnessInput['calendar']
    marketOpen?: boolean | null
    /** The exchange's, for a last trade shown as a date. */
    timeZone?: string | null
    /** Injected in tests; real callers use the wall clock. */
    now?: number
  } = {},
): string {
  const { stamp = 'ours', cached = false, delayedMinutes = null, calendar = 'always-open', marketOpen, timeZone, now = Date.now() } = opts
  if (!iso) return '—'
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return '—'

  const f = classifyFreshness({ quoteTime: ts, now, cached, delayedMinutes, calendar, marketOpen })
  switch (f.kind) {
    case 'unknown':
      return '—'
    case 'cached':
      return f.ageSec == null ? 'cached' : `cached · ${formatAge(f.ageSec)} ago`
    case 'delayed':
      return `delayed ${f.delayedMinutes}m`
    case 'atClose':
      return 'at close'
    case 'lastTrade':
      return `last trade ${formatInZone(ts, timeZone, now)}`
    case 'live':
      // The one place the two stamp kinds diverge, and the reason `stamp` exists.
      return stamp === 'vendor' ? 'live' : 'just now'
    default:
      return `${formatAge(f.ageSec as number)} ago`
  }
}

/** "Dec 22, 16:48 GMT", with the year when it is not this one. A zone the runtime does not know reads in UTC. */
function formatInZone(ts: number, timeZone: string | null | undefined, now: number): string {
  const year = new Date(ts).getUTCFullYear() === new Date(now).getUTCFullYear() ? undefined : 'numeric'
  const inZone = (zone: string) => new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).format(ts)
  try {
    return inZone(timeZone || 'UTC')
  } catch {
    return inZone('UTC')
  }
}

/** The text beside a price: its age, judged by the market it trades on (Q-198). Whether it is live is for the pill to say (Q-226). */
export function formatQuoteAge(quote: Partial<QuoteMarket> & { quoteTime?: string | null }, now?: number): string {
  const { quoteTime, marketOpen, calendar, timeZone } = quote
  return formatFreshness(quoteTime, { marketOpen, calendar, timeZone, now })
}

/**
 * Parse a Yahoo Finance quote timestamp into an ISO string.
 * Shared by darkpool and briefs API routes.
 *
 * Phase 14 wave 17: defensive bounds + try/catch around `.toISOString()`.
 * V8 throws RangeError when the date is outside ±100 million days from
 * the epoch (≈ year -271820 to year 275760). A negative or impossibly-large
 * timestamp from a misconfigured upstream would crash the route. We now
 * clamp to the V8 valid range and swallow the throw as a defensive
 * fallback.
 */
const MS_MAX = 8.64e15  // V8 max date: ±100 million days from epoch
const MS_MIN = -8.64e15

function safeToIso(ms: number): string | null {
  if (!Number.isFinite(ms)) return null
  if (ms < MS_MIN || ms > MS_MAX) return null
  try {
    return new Date(ms).toISOString()
  } catch {
    return null
  }
}

export function parseQuoteTime(ts: unknown): string | null {
  if (ts == null) return null
  if (ts instanceof Date) {
    const t = ts.getTime()
    return Number.isFinite(t) ? safeToIso(t) : null
  }
  if (typeof ts === 'string') {
    const d = new Date(ts)
    return Number.isFinite(d.getTime()) ? safeToIso(d.getTime()) : null
  }
  if (typeof ts === 'number') {
    const ms = ts > 1e12 ? ts : ts * 1000
    return safeToIso(ms)
  }
  return null
}

/**
 * Safe YYYY-MM-DD date formatter.
 *
 * Phase 14 wave 41 — SSOT for the common pattern in options components:
 *
 *   value instanceof Date ? value.toISOString().slice(0,10) : new Date(value).toISOString().slice(0,10)
 *
 * That ternary was duplicated in OptionsChainTable (twice) and was MISSING
 * entirely in FlowScanner — where the unconditional `item.expiration.toISOString()`
 * crashed the whole panel because after `fetch().then(r => r.json())` the
 * `expiration: Date` field is actually a string at runtime (Date is not
 * a JSON-native type — it serialises to a string).
 *
 * This helper accepts Date instances, ISO strings, or epoch numbers
 * (seconds or ms via the 1e12 heuristic) and returns YYYY-MM-DD. Invalid
 * input returns the supplied fallback (default empty string) — callers
 * can use that to render "—" or hide the cell entirely.
 *
 * Reference: HTML §4.10.6 Date inputs — YYYY-MM-DD is the canonical
 *            machine-readable form; sliced from ISO 8601.
 */
export function toIsoDate(value: unknown, fallback = ''): string {
  const iso = parseQuoteTime(value)
  if (iso == null) return fallback
  return iso.slice(0, 10)
}

/**
 * Q-142 — a wall-clock time that renders the SAME text on the server and in
 * the browser.
 *
 * `toLocaleString()` without a `timeZone` formats in the zone of whatever
 * process runs it: UTC on the server during SSR, the viewer's zone during
 * hydration. On a server-rendered page the two strings differ and React throws
 * error #418 (measured on production /briefs, 2026-10-01: SSR "03:15 PM",
 * hydration in Asia/Singapore "11:15 PM"). US market data is quoted in exchange
 * time, so the zone is fixed to America/New_York and the text says "ET".
 *
 * Assembled from `formatToParts` with plain spaces rather than taken from
 * `format()`, because ICU versions disagree on the separator before AM/PM
 * (U+202F in newer ICU, a space in older), and Node and the browser need not
 * ship the same ICU.
 *
 * The zone is printed as EDT or EST, not "ET" (red-team H2, 2026-10-17): on
 * the November fall-back morning 1:30 AM happens twice, and "1:30 AM ET" named
 * two different instants. Both abbreviations are fixed by the zone, so the
 * text is still the same on the server and in every browser.
 */
const ET_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZoneName: 'short',
})

export function formatEtDateTime(
  iso: string | null | undefined,
  opts: { weekday?: boolean } = {},
): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return '—'
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {}
  for (const part of ET_FORMAT.formatToParts(new Date(t))) p[part.type] = part.value
  const date = `${opts.weekday ? `${p.weekday}, ` : ''}${p.month} ${p.day}`
  return `${date}, ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`
}

/**
 * The locale every number and date in the UI is formatted in.
 *
 * The UI is English. A bare `toLocaleString()` formats in the locale of
 * whatever process runs it, so on a server-rendered page the server's en-US
 * text met a German browser's "-600.000" and React threw #418 (red-team H1,
 * `/portfolio`, 2026-10-17). Outside SSR it still printed one number three
 * ways depending on the viewer. `__tests__/architecture/locale-fixed.test.ts`
 * forbids the bare form.
 */
export const UI_LOCALE = 'en-US'

function toDate(v: Date | string | number | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isFinite(d.getTime()) ? d : null
}

/**
 * A clock time in the VIEWER's zone, with the zone named ("3:04:05 PM GMT+8").
 * For client-side "fetched at" stamps; market times use formatEtDateTime.
 */
export function formatLocalTime(v: Date | string | number | null | undefined): string {
  const d = toDate(v)
  return d ? d.toLocaleTimeString(UI_LOCALE, { timeZoneName: 'short' }) : '—'
}

/** A date and clock time in the viewer's zone, with the zone named. */
export function formatLocalDateTime(v: Date | string | number | null | undefined): string {
  const d = toDate(v)
  return d ? d.toLocaleString(UI_LOCALE, { timeZoneName: 'short' }) : '—'
}

/**
 * What Yahoo counts in a volume. That of a coin is an amount in the currency of its pair: on BTC-USD it is
 * a fortieth of the market value a day (2027-01-01). Null where no unit is known, as for an index.
 */
export function volumeUnit(quoteType: unknown, currency: unknown): string | null {
  if (quoteType === 'EQUITY' || quoteType === 'ETF') return 'shares'
  if (quoteType === 'FUTURE') return 'contracts'
  return quoteType === 'CRYPTOCURRENCY' && typeof currency === 'string' ? currency : null
}
