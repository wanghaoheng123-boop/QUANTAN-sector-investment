/**
 * US equities market-hours helper — timezone-aware via the Intl API.
 *
 * Phase 13 S2 fix (F-NEW): the previous implementation in
 * `app/api/stream/[ticker]/route.ts` used `Date.prototype.getTimezoneOffset()`
 * to detect DST, which returns the *server's* offset. On Vercel / AWS Lambda
 * the server runs UTC, so both January and July offsets are 0 and `isDST`
 * is always false — the market-open window was off by one hour for ~7
 * months a year (mid-March through early November).
 *
 * This implementation uses the standard `Intl.DateTimeFormat` API with the
 * IANA timezone "America/New_York" so the runtime timezone is irrelevant.
 *
 * Reference: NYSE & NASDAQ regular session is Mon–Fri 09:30–16:00 ET.
 *   https://www.nyse.com/markets/hours-calendars
 */

const NY_TIMEZONE = 'America/New_York'

const DAY_MS = 86_400_000

/** 09:30 ET, in minutes since NY midnight. */
const SESSION_OPEN_MINUTES = 9 * 60 + 30
/**
 * Trading before the open starts at 04:00; trading after the close lasts four hours, on half
 * days too. NYSE Arca's overnight session, 21:00 to 04:00, is left out.
 */
const EXTENDED_OPEN_MINUTES = 4 * 60
const AFTER_CLOSE_MINUTES = 4 * 60

/** Easter Sunday as [month, day] (Meeus, Astronomical Algorithms, 1991, ch. 8). */
function easter(year: number): [number, number] {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114
  return [Math.floor(n / 31), (n % 31) + 1]
}

/** Holidays on a fixed date. One on a Sunday is kept on Monday, one on a Saturday on Friday. */
const FIXED_HOLIDAYS: ReadonlySet<string> = new Set(['1-1', '6-19', '7-4', '12-25'])

/**
 * When the NYSE's regular session of a date ends, in minutes since midnight in New York;
 * null when there is none. The date is a label: midnight UTC of that calendar day.
 *
 * Rules: https://www.nyse.com/trade/hours-calendars. They give every trading day from
 * August 2021 to December 2026 but one, and the calendar published for 2026 to 2028.
 * A closure decided at short notice (a day of mourning, a storm) is not in them.
 */
function sessionEndMinutes(date: Date): number | null {
  const weekday = date.getUTCDay()
  if (weekday === 0 || weekday === 6) return null
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const week = Math.ceil(day / 7)
  const isFixedHoliday = (offset: number) => {
    const d = new Date(date.getTime() + offset * DAY_MS)
    return FIXED_HOLIDAYS.has(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`)
  }
  const [easterMonth, easterDay] = easter(date.getUTCFullYear())
  const holiday =
    isFixedHoliday(0) ||
    (weekday === 1 && isFixedHoliday(-1)) ||
    // The last day of the year is always a trading day.
    (weekday === 5 && isFixedHoliday(1) && !(month === 12 && day === 31)) ||
    (weekday === 1 && week === 3 && (month === 1 || month === 2)) || // Martin Luther King Jr., Washington
    (weekday === 1 && month === 5 && day > 24) || // Memorial Day
    (weekday === 1 && month === 9 && week === 1) || // Labor Day
    (weekday === 4 && month === 11 && week === 4) || // Thanksgiving
    date.getTime() === Date.UTC(date.getUTCFullYear(), easterMonth - 1, easterDay - 2) // Good Friday
  if (holiday) return null
  const early =
    (month === 7 && day === 3) ||
    (month === 12 && day === 24) ||
    (weekday === 5 && month === 11 && day > 22 && day < 30) // the day after Thanksgiving
  return (early ? 13 : 16) * 60
}

export type UsMarketPhase = 'CLOSED' | 'PRE' | 'RTH' | 'AH'

/** Which part of the US trading day it is. */
export function usMarketPhase(now: Date = new Date()): UsMarketPhase {
  const { date, minutes } = nyDateTime(now)
  const end = sessionEndMinutes(date)
  if (end === null || minutes < EXTENDED_OPEN_MINUTES || minutes >= end + AFTER_CLOSE_MINUTES) return 'CLOSED'
  if (minutes < SESSION_OPEN_MINUTES) return 'PRE'
  return minutes < end ? 'RTH' : 'AH'
}

/** True while the regular session of the NYSE and NASDAQ runs. */
export function isMarketOpen(now: Date = new Date()): boolean {
  return usMarketPhase(now) === 'RTH'
}

/**
 * Minutes until next market open (or 0 if currently open).
 * Useful for SSE heartbeat scheduling and stale-data badges.
 */
export function minutesUntilNextOpen(now: Date = new Date()): number {
  if (isMarketOpen(now)) return 0
  // Up to 7 days lookahead.
  for (let i = 0; i < 7 * 24 * 60; i += 5) {
    const probe = new Date(now.getTime() + i * 60 * 1000)
    if (isMarketOpen(probe)) return i
  }
  return -1  // never opens? unreachable for live calendar.
}

/* ------------------------------------------------------------------------- *
 * Session boundaries (Q-101, 2026-09-13)
 *
 * WHY THIS EXISTS. `DataFreshnessIndicator` classified a quote by wall-clock
 * age alone, so it rendered red "Stale — refresh" for every hour the market was
 * shut. Measured on production 2026-09-13 (a Sunday), /desk carried
 * `aria-label="Data is stale, 151223 seconds old; consider refreshing"` — 42
 * hours — beside the site's own MarketStatus pill reading CLOSED. The feed was
 * healthy; Friday's close is the freshest datum that exists.
 *
 * The regular session is 32.5h of a 168h week, so that alarm was on for ~80% of
 * wall-clock time with nothing wrong, and the "next action" it named (refresh)
 * could not help. `alertDecision`'s own docstring in this repo already states
 * the cost: alert fatigue is how the next real outage goes unread.
 *
 * These helpers answer the question that distinguishes the two cases: is this
 * quote from the most recent session, or did the feed miss a whole session?
 *
 * NO GRACE CONSTANT. An earlier sketch compared the quote against 16:00 ET
 * minus a tolerance, which needs a tuned threshold. Anchoring on the session
 * OPEN removes the tuning entirely: any stamp from 09:30 ET of the latest
 * session onward is current-as-of-close, and anything earlier means a session
 * went by without a tick. Measured against the live desk basket (28
 * instruments, 2026-09-11 session): 27 stamp exactly 16:00 ET and ^VIX stamps
 * 16:15 ET, so stamps after the close are normal and the window must stay open
 * forward — which anchoring on the open does for free.
 *
 * KNOWN GAP: a closure decided at short notice is not in the calendar above, so
 * on such a day the session looks open and healthy prices read as stale.
 * ------------------------------------------------------------------------- */

/** NY wall-clock fields of an instant, as plain numbers. */
interface NyDateTime {
  ymd: number      // YYYYMMDD, comparable as an integer
  minutes: number  // minutes since NY midnight
  date: Date       // the same day as a label: its midnight in UTC
}

const NY_FULL_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function nyDateTime(d: Date): NyDateTime {
  const parts = NY_FULL_FORMATTER.formatToParts(d)
  let year = 0, month = 0, day = 0, hour = 0, minute = 0
  for (const p of parts) {
    if (p.type === 'year') year = parseInt(p.value, 10)
    else if (p.type === 'month') month = parseInt(p.value, 10)
    else if (p.type === 'day') day = parseInt(p.value, 10)
    else if (p.type === 'hour') hour = parseInt(p.value, 10)
    else if (p.type === 'minute') minute = parseInt(p.value, 10)
  }
  if (hour === 24) hour = 0
  return { ymd: year * 10000 + month * 100 + day, minutes: hour * 60 + minute, date: new Date(Date.UTC(year, month - 1, day)) }
}

/**
 * The instant at which the regular session of a day ends: 16:00 in New York, 13:00 on a half
 * day. The day is a label, its date in UTC, which is how Yahoo stamps the expiry of an option
 * (00:00 UTC). A day without a session counts as a full one; an invalid date stays invalid.
 */
export function sessionEndInstant(day: Date): Date {
  if (Number.isNaN(day.getTime())) return day
  const label = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())
  const end = sessionEndMinutes(new Date(label)) ?? 16 * 60
  // New York is five hours behind UTC, or four: its own clock says which.
  const inWinter = new Date(label + (end + 5 * 60) * 60_000)
  return new Date(inWinter.getTime() - (nyDateTime(inWinter).minutes - end) * 60_000)
}

/** Calendar days from today in New York to a day, which is a label like the one above. */
export function calendarDaysUntil(day: Date, now: Date = new Date()): number {
  return Math.floor(day.getTime() / DAY_MS) - nyDateTime(now).date.getTime() / DAY_MS
}

/**
 * NY calendar date (YYYYMMDD) of the most recent regular session that has
 * already begun — today if there is one and it is past 09:30 ET, else the one before.
 *
 * Calendar arithmetic only. The walk steps back a date *label*, never an
 * instant, so it is immune to DST — the bug this file's header was written about.
 */
export function lastSessionDateYmd(now: Date = new Date()): number {
  const { date, minutes } = nyDateTime(now)
  let day = minutes >= SESSION_OPEN_MINUTES ? date : new Date(date.getTime() - DAY_MS)
  while (sessionEndMinutes(day) === null) day = new Date(day.getTime() - DAY_MS)
  return day.getUTCFullYear() * 10000 + (day.getUTCMonth() + 1) * 100 + day.getUTCDate()
}

/**
 * True when `quoteTime` is stamped at or after the open of the most recent
 * session — i.e. the value is current as of the latest close, not a value that
 * skipped a session.
 */
export function isFromLatestSession(quoteTime: Date, now: Date = new Date()): boolean {
  const q = nyDateTime(quoteTime)
  const sessionYmd = lastSessionDateYmd(now)
  if (q.ymd > sessionYmd) return true
  if (q.ymd < sessionYmd) return false
  return q.minutes >= SESSION_OPEN_MINUTES
}

const NY_LABEL_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TIMEZONE,
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
  hour12: false,
  timeZoneName: 'short',
})

/**
 * "Fri 16:00 EDT" — the stamp itself, so changing the alarm never hides the
 * number. EDT/EST rather than "ET" (red-team R2-243-4): on the fall-back
 * morning 01:30 happens twice, and "ET" named both the same. Assembled from
 * parts so no ICU-specific separator leaks in.
 */
export function formatNySessionStamp(d: Date): string {
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {}
  for (const part of NY_LABEL_FORMATTER.formatToParts(d)) p[part.type] = part.value
  return `${p.weekday} ${p.hour}:${p.minute} ${p.timeZoneName}`
}
