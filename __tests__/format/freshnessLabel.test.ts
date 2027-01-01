/**
 * Q-101 — `formatFreshness` had zero tests while rendering on eight surfaces.
 *
 * Q-114 (2026-09-24) — it now DELEGATES to `classifyFreshness`, so four
 * assertions below changed. Three of them were pinning the second vocabulary
 * this ticket removed (the 30s "live" boundary, and `formatAge`'s finer
 * "3m 05s" wording); the fourth was an explicit "CANNOT DO" recording that the
 * function knew nothing about caching, delay or the market session.
 *
 * That last one is the good kind of failing test: it documented a limitation
 * and broke the moment the limitation was lifted, which is exactly what it was
 * for. It is replaced by assertions of the capability, not deleted.
 */
import { describe, it, expect } from 'vitest'
import { formatFreshness, formatQuoteAge } from '@/lib/format'

describe('formatFreshness', () => {
  const isoAgo = (sec: number) => new Date(Date.now() - sec * 1000).toISOString()

  it.each([null, undefined, ''])('a missing timestamp is UNKNOWN, not stale (%s)', (v) => {
    // I2: "Stale data displays as STALE with age. Missing data displays as
    // MISSING." Returning 'stale' asserted an age nobody knew.
    expect(formatFreshness(v as string | null | undefined)).toBe('—')
  })

  it('an unparseable timestamp is also unknown, not stale', () => {
    expect(formatFreshness('not-a-date')).toBe('—')
  })

  it('a VENDOR stamp under the live threshold reads live', () => {
    // Q-114: the boundary is classifyFreshness's LIVE_MAX_SEC (10s), not the
    // 30s this file used to pin.
    expect(formatFreshness(isoAgo(5), { stamp: 'vendor' })).toBe('live')
    expect(formatFreshness(isoAgo(29), { stamp: 'vendor' })).not.toBe('live')
  })

  it('OUR OWN clock never reads live, however recent', () => {
    // fetchedAt/computedAt measure when we pulled or computed, not the data's
    // age — and 'ours' is the default, so forgetting the option is safe.
    expect(formatFreshness(isoAgo(1))).toBe('just now')
    expect(formatFreshness(isoAgo(1), { stamp: 'ours' })).toBe('just now')
  })

  it('between 30s and 120s reads in seconds', () => {
    expect(formatFreshness(isoAgo(45))).toMatch(/^4[45]s ago$/)
  })

  it('minutes and hours use the shared formatAge wording', () => {
    // Q-114: one wording across the product — formatAge's, which keeps the
    // seconds/minutes remainder the indicator's aria text already used.
    expect(formatFreshness(isoAgo(3 * 60 + 5))).toBe('3m 05s ago')
    expect(formatFreshness(isoAgo(2 * 3600 + 60))).toBe('2h 01m ago')
  })

  it('a future timestamp clamps at zero rather than going negative', () => {
    expect(formatFreshness(new Date(Date.now() + 60_000).toISOString(), { stamp: 'vendor' })).toBe('live')
    expect(formatFreshness(new Date(Date.now() + 60_000).toISOString())).toBe('just now')
  })

  it('Q-114: it now DOES know about caching, vendor delay and the session', () => {
    // This replaces a "CANNOT DO" assertion. A Friday close read on a Sunday
    // used to read "42h ago" here while DataFreshnessIndicator read
    // "At close · Fri 16:00 ET" — two vocabularies for one fact.
    const now = Date.UTC(2026, 5, 14, 15, 0, 0)          // Sunday
    const friClose = Date.UTC(2026, 5, 12, 20, 0, 0)     // Fri 16:00 ET
    expect(formatFreshness(new Date(friClose).toISOString(),
      { now, stamp: 'vendor', calendar: 'us-equity' })).toBe('at close')
    expect(formatFreshness(isoAgo(2), { stamp: 'vendor', cached: true })).toMatch(/^cached/)
    expect(formatFreshness(isoAgo(2), { stamp: 'vendor', delayedMinutes: 15 })).toBe('delayed 15m')
  })

  it('WHAT IT STILL CANNOT DO — asserted, so a green run is not a proof', () => {
    // Without a calendar it is wall-clock naive: the same Friday close on a
    // Sunday reads as an age, not "at close". That default is deliberate —
    // over-alarming is the safe thing to forget (see lib/data/freshness.ts).
    const now = Date.UTC(2026, 5, 14, 15, 0, 0)
    const friClose = Date.UTC(2026, 5, 12, 20, 0, 0)
    expect(formatFreshness(new Date(friClose).toISOString(), { now, stamp: 'vendor' })).toMatch(/ago$/)
  })
})

describe('formatQuoteAge — judged by the security\'s own market (Q-198)', () => {
  const NIGHT_IN_NEW_YORK = Date.parse('2026-12-23T04:30:00Z')
  const US = { calendar: 'us-equity', timeZone: 'America/New_York' } as const
  const TOKYO = { calendar: 'unknown', timeZone: 'Asia/Tokyo' } as const
  const LONDON = { calendar: 'unknown', timeZone: 'Europe/London' } as const

  it.each([
    ['open, delayed by its exchange', { ...TOKYO, marketOpen: true, quoteTime: '2026-12-23T04:15:00Z' }, '15m 00s ago'],
    ['open, just traded', { ...TOKYO, marketOpen: true, quoteTime: '2026-12-23T04:29:55Z' }, 'just now'],
    ['closed abroad: the day and time there, never "at close"', { ...LONDON, marketOpen: false, quoteTime: '2026-12-22T16:48:00Z' }, 'last trade Dec 22, 16:48 GMT'],
    ['closed abroad, already the next day there', { ...TOKYO, marketOpen: false, quoteTime: '2026-12-22T15:30:00Z' }, 'last trade Dec 23, 00:30 GMT+9'],
    ['not known to be open or closed', { ...TOKYO, marketOpen: null, quoteTime: '2026-12-23T04:15:00Z' }, 'last trade Dec 23, 13:15 GMT+9'],
    ['a zone this browser does not know', { ...TOKYO, timeZone: 'Mars/Olympus', marketOpen: false, quoteTime: '2026-12-22T15:30:00Z' }, 'last trade Dec 22, 15:30 UTC'],
    ['a trade from another year says so', { ...TOKYO, marketOpen: false, quoteTime: '2024-03-08T06:00:00Z' }, 'last trade Mar 8, 2024, 15:00 GMT+9'],
    ['no zone', { ...TOKYO, timeZone: null, marketOpen: false, quoteTime: '2026-12-22T15:30:00Z' }, 'last trade Dec 22, 15:30 UTC'],
    ['US after the close', { ...US, marketOpen: false, quoteTime: '2026-12-22T21:00:00Z' }, 'at close'],
    ['US after an early close, while our clock still says open', { ...US, marketOpen: false, quoteTime: '2026-12-24T18:00:00Z', now: '2026-12-24T19:00:00Z' }, 'at close'],
    ['US after the close, but a session was missed', { ...US, marketOpen: false, quoteTime: '2026-12-21T21:00:00Z' }, '31h 30m ago'],
    ['US, Yahoo says open although our clock says closed', { ...US, marketOpen: true, quoteTime: '2026-12-23T04:20:00Z' }, '10m 00s ago'],
    ['US, Yahoo does not say: our clock decides', { ...US, marketOpen: null, quoteTime: '2026-12-22T21:00:00Z' }, 'at close'],
    ['no trade time', { ...LONDON, marketOpen: false, quoteTime: null }, '—'],
    ['an answer from before the market fields existed', { quoteTime: '2026-12-23T04:15:00Z' }, '15m 00s ago'],
  ])('%s', (_name, { now, ...quote }: Parameters<typeof formatQuoteAge>[0] & { now?: string }, text) => {
    expect(formatQuoteAge(quote, now ? Date.parse(now) : NIGHT_IN_NEW_YORK)).toBe(text)
  })

  it('LIMIT: on a closure decided at short notice the last session still reads as an age', () => {
    // 2025-01-09, a day of mourning. Regular holidays need the calendar of Q-202.
    expect(formatQuoteAge({ ...US, marketOpen: false, quoteTime: '2025-01-08T21:00:00Z' }, Date.parse('2025-01-09T15:00:00Z'))).toBe('18h 00m ago')
  })
})
