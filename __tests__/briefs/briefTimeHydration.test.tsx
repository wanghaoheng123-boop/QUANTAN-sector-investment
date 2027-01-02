/**
 * Q-142 — the brief pages are server-rendered with data, so every time they
 * print must come out the same in the server's zone and in the viewer's.
 *
 * `toLocaleString()` without a `timeZone` broke that: production /briefs
 * rendered "03:15 PM" on the server (UTC) and "11:15 PM" on hydration in
 * Asia/Singapore, and React threw error #418 on every load. This renders each
 * page component under three zones and requires byte-identical markup — the
 * property hydration needs, rather than the implementation that provides it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import BriefCard from '@/app/briefs/BriefCard'
import BriefsPage from '@/app/briefs/page'
import { GET } from '@/app/api/briefs/[sector]/route'
import { NextRequest } from 'next/server'
import { DEGRADED_CACHE_CONTROL } from '@/lib/api/reliability'
import LiveBriefClient from '@/app/briefs/sector/[sector]/LiveBriefClient'
import type { SectorBrief } from '@/lib/briefs/sectorBrief'
import { formatEtDateTime } from '@/lib/format'

const { getAllSectorBriefs, buildSectorBrief } = vi.hoisted(() => ({ getAllSectorBriefs: vi.fn(), buildSectorBrief: vi.fn() }))
vi.mock('@/lib/briefs/sectorBrief', async (original) => ({ ...await original<object>(), getAllSectorBriefs, buildSectorBrief }))

const ORIGINAL_TZ = process.env.TZ
afterEach(() => { process.env.TZ = ORIGINAL_TZ })

/** Three zones: UTC, and two on opposite sides of the date line from New York. */
const ZONES = ['UTC', 'Asia/Singapore', 'Pacific/Honolulu']

function brief(over: Partial<SectorBrief> = {}): SectorBrief {
  return {
    id: 'technology-test', sector: 'technology', sectorName: 'Technology',
    fetchedAt: '2026-10-01T15:15:40.000Z', lastUpdated: '2026-10-01T15:15:00.000Z',
    price: 250.12, change: 1.5, changePct: 0.6, quoteTime: '2026-10-01T15:15:00.000Z',
    high52w: 260, low52w: 180, priceVsHighPct: -3.8, priceVsLowPct: 38.9,
    volume: null, avgVolume: null, avgVolume10d: null, marketCap: null, peRatio: 31.2,
    paidOut: null,
    holdings: [], holdingsAvgChange: null,
    news: [{ title: 'Headline', publisher: 'Wire', publishedAt: '2026-10-01T03:05:00.000Z', snippet: null, link: 'https://example.com/a', tickers: [] }],
    signals: [], summary: 'summary', source: 'Yahoo Finance', dataQuality: 'complete', dataQualityNote: null,
    ...over,
  }
}

function renderUnder(tz: string, el: () => ReactElement): string {
  process.env.TZ = tz
  return renderToStaticMarkup(el())
}

describe('Q-142: brief pages render the same text in every zone', () => {
  it('the zone switch is real — a zone-less toLocaleString differs (positive control)', () => {
    // If the runtime ignored TZ changes, the identity tests below would pass vacuously.
    const t = new Date('2026-10-01T15:15:00.000Z')
    const seen = ZONES.map((z) => { process.env.TZ = z; return t.toLocaleString('en-US') })
    expect(new Set(seen).size).toBe(ZONES.length)
  })

  it('BriefCard', () => {
    const out = ZONES.map((z) => renderUnder(z, () => <BriefCard brief={brief()} />))
    expect(new Set(out).size).toBe(1)
    expect(out[0]).toContain('Thu, Oct 1, 11:15 AM EDT')
  })

  it('LiveBriefClient (quote time, headline time, footer)', () => {
    const out = ZONES.map((z) => renderUnder(z, () => <LiveBriefClient slug="technology" initialBrief={brief()} />))
    expect(new Set(out).size).toBe(1)
    expect(out[0]).toContain('Thu, Oct 1, 11:15 AM EDT')  // header + footer quote time
    expect(out[0]).toContain('Sep 30, 11:05 PM EDT')      // headline crosses midnight in New York
    expect(out[0]).toContain('Fetched: Oct 1, 11:15 AM EDT')
    // Red-team R2-242-2: the sector brief renders the shared source badge.
    expect(out[0]).toContain('data-source-kind="unclassified"')
    expect(out[0]).toContain('via example.com')
  })

  // Q-313 — a yield without a day hid that it was a month old.
  it('the payouts of the fund name their newest day', () => {
    const html = (over: Partial<SectorBrief>) => renderToStaticMarkup(<LiveBriefClient slug="technology" initialBrief={brief({ peRatio: null, ...over })} />).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    expect(html({ paidOut: { ofPrice: 0.0421, days: 3, from: '2025-12-22', to: '2026-09-21' } })).toContain('Paid out in a year 4.21% of the latest price. 3 ex-dividend days, 2025-12-22 to 2026-09-21; the money comes later.')
    expect(html({})).not.toMatch(/Paid out|Key Statistics/)
  })

  it('a missing quote time is stated, not replaced by a guess at the market phase', () => {
    const html = renderToStaticMarkup(<LiveBriefClient slug="technology" initialBrief={brief({ lastUpdated: null })} />)
    expect(html).toContain('Quote time not reported')
    expect(html).not.toMatch(/Pre\/post-market|session close/i)
  })
})

describe('formatEtDateTime', () => {
  it('uses New York time across the DST boundary', () => {
    expect(formatEtDateTime('2026-07-01T16:00:00.000Z')).toBe('Jul 1, 12:00 PM EDT') // UTC-4
    expect(formatEtDateTime('2026-01-15T16:00:00.000Z')).toBe('Jan 15, 11:00 AM EST') // UTC-5
  })

  it('names the two instants of the fall-back hour apart (red-team H2)', () => {
    // 2026-11-01: 1:30 AM happens twice in New York. "ET" printed both the same.
    expect(formatEtDateTime('2026-11-01T05:30:00.000Z')).toBe('Nov 1, 1:30 AM EDT')
    expect(formatEtDateTime('2026-11-01T06:30:00.000Z')).toBe('Nov 1, 1:30 AM EST')
  })

  it('adds the weekday on request', () => {
    expect(formatEtDateTime('2026-10-01T15:15:00.000Z', { weekday: true })).toBe('Thu, Oct 1, 11:15 AM EDT')
  })

  it('uses plain spaces only — no ICU-specific separators to diverge on', () => {
    expect(formatEtDateTime('2026-10-01T15:15:00.000Z')).not.toMatch(/[  ]/)
  })

  it('renders unknown as a dash', () => {
    expect(formatEtDateTime(null)).toBe('—')
    expect(formatEtDateTime(undefined)).toBe('—')
    expect(formatEtDateTime('not a date')).toBe('—')
  })
})

describe('Q-219: complete data is not live data', () => {
  const text = (html: string) => html.replace(/<[^>]*>/g, ' ')

  it('a brief with an old close says its data is loaded, never LIVE', () => {
    const page = text(renderToStaticMarkup(<LiveBriefClient slug="technology" initialBrief={brief()} />))
    expect(page).toContain('All data loaded')
    expect(page).toContain('Thu, Oct 1, 11:15 AM EDT')
    expect(page).not.toMatch(/\blive\b/i)
  })

  it('the companies of a brief are our selection, and say so', async () => {
    const one = text(renderToStaticMarkup(<LiveBriefClient slug="technology" initialBrief={brief({ holdings: [{ ticker: 'KO', weight: '—', price: 50, change: 1, changePct: 2 }] })} />))
    expect(one).toContain('Selected holdings')
    expect(one).toContain('picked by hand')
    getAllSectorBriefs.mockResolvedValue({ briefs: [brief()], failedSlugs: [] })
    const all = text(renderToStaticMarkup(await BriefsPage()))
    expect(all).toContain('picked by hand')
    expect(one + all).not.toMatch(/top holdings/i)
  })

  it('the overview claims neither live data, nor a refresh or ratings it does not have', async () => {
    getAllSectorBriefs.mockResolvedValue({ briefs: [brief()], failedSlugs: [] })
    const page = text(renderToStaticMarkup(await BriefsPage()))
    expect(page).toContain('All data loaded from Yahoo Finance')
    expect(page).not.toMatch(/\blive\b|every 5 minutes|analyst rating/i)
  })

  it.each([
    ['complete', null, 's-maxage=60, stale-while-revalidate=300'],
    ['partial', '◐ Partial', DEGRADED_CACHE_CONTROL],
    ['unavailable', '✕ Unavailable', DEGRADED_CACHE_CONTROL],
  ] as const)('%s: the card and the cache header follow it', async (dataQuality, mark, cacheControl) => {
    const card = text(renderToStaticMarkup(<BriefCard brief={brief({ dataQuality })} />))
    if (mark) expect(card).toContain(mark)
    else expect(card).not.toMatch(/Partial|Unavailable/)
    buildSectorBrief.mockResolvedValue(brief({ dataQuality }))
    const res = await GET(new NextRequest('http://localhost/api/briefs/technology'), { params: Promise.resolve({ sector: 'technology' }) })
    expect(res.headers.get('Cache-Control')).toBe(cacheControl)
  })

  it('the card says that its high is the 52-week high, not the high of the day', () => {
    expect(text(renderToStaticMarkup(<BriefCard brief={brief({ high52w: 1234.5 })} />))).toMatch(/(?<!\S)52W High: \$1,234\.50/)
  })
})
