/**
 * Direct unit tests for the sector-brief builder (UX-26).
 *
 * Before 2026-08-15 this logic was only reachable through an HTTP route, and
 * the two pages that rendered it reached it by fetching their own deployment.
 * Nothing tested it in-process, so the outage — an internal hop failing while
 * the same route answered 200 externally — had no test that could have caught
 * it. The builder now lives in lib/ with an injectable upstream seam, and these
 * tests exercise it with fake fetchers: no network, deterministic, and they
 * pin the two behaviours the pages depend on.
 *
 *   1. An UNKNOWN SECTOR and a DEAD UPSTREAM are different results. Unknown
 *      slug → null (the route 404s, the page shows "Sector not found").
 *      Yahoo down → a real brief with dataQuality:'unavailable'. If those ever
 *      collapse into one another, the honest "degraded" pill on /briefs starts
 *      lying again in one direction or the other.
 *   2. `getSectorBriefSafe` RESOLVES on a throwing upstream — it never rejects.
 *      That is the exact shape the old page got wrong: `return res.json()`
 *      inside a `try` returns before the catch can apply, so the rejection
 *      escaped and crashed the server render (digest 2384324333).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  buildSectorBrief,
  getSectorBriefSafe,
  getAllSectorBriefs,
  aggregateDataQuality,
  briefsHealth,
  type BriefFetchers,
  type SectorBrief,
} from '@/lib/briefs/sectorBrief'
import { SECTORS } from '@/lib/sectors'

// ─── Fakes ────────────────────────────────────────────────────────────────────

const QUOTE = {
  regularMarketPrice: 250.5,
  regularMarketChange: 2.5,
  regularMarketChangePercent: 1.01,
  regularMarketTime: new Date('2026-08-14T20:00:00Z'),
  regularMarketVolume: 5_000_000,
  averageDailyVolume3Month: 4_000_000,
  marketCap: 75_000_000_000,
  fiftyTwoWeekHigh: 260,
  fiftyTwoWeekLow: 180,
  // For a sector ETF, Yahoo puts P/E and 10-day volume on the QUOTE (measured
  // on all 11 sector ETFs, 2026-10-16). Values here are synthetic.
  trailingPE: 31.2,
  averageDailyVolume10Day: 3_800_000,
}

const at = (day: string) => new Date(`${day}T13:30:00Z`)
/** Bars and payouts of a fund. The newest payout is ten days old. The amounts are invented. */
const CHART = {
  quotes: ['2026-08-13', '2026-08-14'].map((day, i) => ({ date: at(day), open: 200, high: 260, low: 190, close: 240 + i * 10, volume: 1000 })),
  meta: { exchangeTimezoneName: 'America/New_York', instrumentType: 'ETF', regularMarketPrice: 250, regularMarketTime: new Date('2026-08-14T20:00:00Z') },
  dividends: ['2026-08-04', '2026-05-04', '2026-02-03', '2025-11-04', '2025-08-04'].map((day, i) => ({ date: at(day), amount: 1 + i })),
}

const NEWS = {
  news: [
    {
      title: 'Chipmakers rally',
      publisher: 'Reuters',
      // Yahoo's real field (a Date via yahoo-finance2); it never sends publishedAt.
      providerPublishTime: new Date('2026-08-14T18:00:00Z'),
      summary: 'Semis led the tape.',
      link: 'https://example.test/a',
      relatedTickers: ['NVDA', 'AMD'],
    },
    {
      // Dropped by isSafeHttpUrl — the client renders link in an <a href>.
      title: 'Hostile upstream item',
      publisher: 'Nobody',
      link: 'javascript:alert(1)',
    },
  ],
}

/** Every call resolves with healthy data. */
function healthyFetchers(): BriefFetchers {
  return {
    quotes: vi.fn(async (symbols: string[]) => symbols.map((symbol) => ({ ...QUOTE, symbol }))),
    chart: vi.fn(async () => CHART),
    search: vi.fn(async () => NEWS),
  }
}

/** Every call rejects — the "Yahoo is down" case. */
function deadFetchers(): BriefFetchers {
  const boom = async () => { throw new Error('yahoo 403') }
  return { quotes: boom, chart: boom, search: boom }
}

/** Throws SYNCHRONOUSLY, so the builder itself rejects rather than degrading. */
function explodingFetchers(): BriefFetchers {
  const boom = () => { throw new Error('upstream client blew up') }
  return { quotes: boom, chart: boom, search: boom }
}

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  // fetchWithFallback / getSectorBriefSafe log on the degraded paths by design.
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { warn.mockRestore() })

// ─── buildSectorBrief ─────────────────────────────────────────────────────────

describe('buildSectorBrief — happy path', () => {
  it('builds a complete brief from healthy upstream data', async () => {
    const brief = await buildSectorBrief('technology', healthyFetchers()) as SectorBrief
    expect(brief).not.toBeNull()
    expect(brief.sector).toBe('technology')
    expect(brief.sectorName).toBe('Technology')
    expect(brief.price).toBe(250.5)
    expect(brief.changePct).toBeCloseTo(1.01, 5)
    expect(brief.high52w).toBe(260)
    expect(brief.peRatio).toBe(31.2)
    expect(brief.paidOut).toEqual({ ofPrice: 10 / 250, days: 4, from: '2025-11-04', to: '2026-08-04' })
    expect(brief.dataQuality).toBe('complete')
    expect(brief.dataQualityNote).toBeNull()
    expect(brief.source).toBe('Yahoo Finance')
  })

  it('the summary dates its move by the last trade, and calls nothing live or of today (Q-219)', async () => {
    const at = async (regularMarketTime: unknown) => {
      return (await buildSectorBrief('technology', { ...healthyFetchers(), quotes: async (symbols) => symbols.map((symbol) => ({ ...QUOTE, symbol, regularMarketTime })) }))!.summary
    }
    const summary = await at(new Date('2026-12-22T21:00:00Z'))
    expect(summary).toMatch(/^Technology sector \(XLK\) at \$250\.50, up 1\.01% on the day \(last trade Dec 22, 4:00 PM EST\)\. /)
    expect(await at(undefined)).toMatch(/\$250\.50, up 1\.01% on the day \(time of the last trade not reported\)\. /)
    expect(summary).not.toMatch(/live|today/i)
  })

  // Q-313 — "Fund Yield" was Yahoo's own figure. It was a month old: 1.66% for XLB, which had paid 2.11% of its price.
  it('says what the fund paid out in a year, and up to which day', async () => {
    const fetchers = healthyFetchers()
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(fetchers.chart).toHaveBeenCalledWith('XLK')
    expect(brief.signals.find((s) => s.key === 'Paid out in a year')).toEqual({ key: 'Paid out in a year', value: '4.00% of the latest price (4 ex-dividend days, 2025-11-04 to 2026-08-04)', impact: 'neutral' })
  })

  it.each([
    ['without payouts', async () => ({ ...CHART, dividends: [] }), 'Not reported by Yahoo Finance: payouts.'],
    ['without bars', async () => ({ ...CHART, quotes: [], meta: undefined }), 'Not reported by Yahoo Finance: payouts.'],
    ['when they fail to load', async () => { throw new Error('yahoo 429') }, 'Failed to load: payouts.'],
  ])('%s the brief names the gap', async (_name, chart, dataQualityNote) => {
    const brief = await buildSectorBrief('technology', { ...healthyFetchers(), chart }) as SectorBrief
    expect(brief).toMatchObject({ paidOut: null, dataQuality: 'partial', dataQualityNote, price: 250.5 })
    expect(brief.signals.map((s) => s.key)).toEqual(['52W Range Position', 'Trailing P/E', 'Sector ETF'])
  })

  it('B1: a healthy day is complete — P/E comes from the quote, where Yahoo puts it for an ETF', async () => {
    const brief = await buildSectorBrief('technology', healthyFetchers()) as SectorBrief
    expect(brief.dataQuality).toBe('complete')
    expect(brief.dataQualityNote).toBeNull()
    expect(brief.signals.find(s => s.key === 'Trailing P/E')?.impact).toBe('neutral')
  })

  it('loads the sector ETF quote and every top holding', async () => {
    const fetchers = healthyFetchers()
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    const tech = SECTORS.find(s => s.slug === 'technology')!
    // One request for the fund and its five holdings.
    expect(fetchers.quotes).toHaveBeenCalledTimes(1)
    expect(fetchers.quotes).toHaveBeenCalledWith([tech.etf, ...tech.topHoldings.slice(0, 5)])
    expect(brief.holdings).toHaveLength(5)
    expect(brief.holdings.map(h => h.ticker)).toEqual(tech.topHoldings.slice(0, 5))
  })

  it('drops news items whose link is not a safe http(s) URL', async () => {
    const brief = await buildSectorBrief('technology', healthyFetchers()) as SectorBrief
    expect(brief.news).toHaveLength(1)
    expect(brief.news[0].link).toBe('https://example.test/a')
    expect(brief.news.some(n => n.link.startsWith('javascript:'))).toBe(false)
  })
})

describe('buildSectorBrief — unknown sector vs dead upstream', () => {
  it('returns null for an unknown slug (the route 404s on this)', async () => {
    expect(await buildSectorBrief('not-a-sector', healthyFetchers())).toBeNull()
    expect(await buildSectorBrief('', healthyFetchers())).toBeNull()
  })

  it('trims the slug before matching', async () => {
    const brief = await buildSectorBrief('  technology  ', healthyFetchers())
    expect(brief?.sector).toBe('technology')
  })

  // CORRECTION (Q-140 / Q-091). This test asserted `price === 0` and a note
  // blaming "Market may be closed or ticker not supported" — a measured-looking
  // zero and a wrong explanation for an outage, both pinned as correct.
  it('returns a brief — NOT null — when every upstream call fails, saying the FEED failed', async () => {
    const brief = await buildSectorBrief('technology', deadFetchers())
    expect(brief).not.toBeNull()
    expect(brief!.dataQuality).toBe('unavailable')
    expect(brief!.dataQualityNote).toBe('The price feed failed for XLK; try again shortly.')
    expect(brief!.dataQualityNote).not.toMatch(/market may|pre\/post/i)
    expect(brief!.price).toBeNull()
    expect(brief!.change).toBeNull()
    expect(brief!.changePct).toBeNull()
    expect(brief!.summary).toMatch(/price unavailable/)
    expect(brief!.summary).not.toMatch(/\$0\.00/)
    expect(brief!.holdings).toEqual([])
    expect(brief!.holdingsAvgChange).toBeNull()
    expect(brief!.news).toEqual([])
  })

  // CORRECTION (Q-091). This test was "reports partial quality when only some
  // fields are missing" and used an EMPTY NEWS LIST as the missing field — so a
  // quiet news day downgraded the brief, with a note blaming "pre/post-market".
  it('Q-091: no news is not a fault — a quiet news day keeps the brief live', async () => {
    const fetchers = healthyFetchers()
    fetchers.search = async () => ({ news: [] })
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(brief.news).toEqual([])
    expect(brief.dataQuality).toBe('complete')
    expect(brief.dataQualityNote).toBeNull()
  })

  it('a FAILED news fetch is partial, and the note names what failed', async () => {
    const fetchers = healthyFetchers()
    fetchers.search = async () => { throw new Error('yahoo 429') }
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(brief.dataQuality).toBe('partial')
    expect(brief.dataQualityNote).toBe('Failed to load: headlines.')
  })

  it('a field Yahoo did not report is named, not blamed on the market phase', async () => {
    const fetchers = healthyFetchers()
    const { trailingPE: _pe, ...quoteWithoutPe } = QUOTE
    fetchers.quotes = async (symbols) => symbols.map((symbol) => ({ ...quoteWithoutPe, symbol }))
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(brief.dataQuality).toBe('partial')
    expect(brief.dataQualityNote).toBe('Not reported by Yahoo Finance: P/E.')
  })

  // Q-220 — "All data loaded" stood above a card with "3 of 5 selected holdings loaded".
  it('a holding without a price is named, and the brief is not complete', async () => {
    const [, second, , fourth] = SECTORS.find((s) => s.slug === 'technology')!.topHoldings
    const fetchers = healthyFetchers()
    fetchers.quotes = async (symbols) => symbols.filter((symbol) => symbol !== second).map((symbol) => ({ ...QUOTE, symbol, ...(symbol === fourth && { regularMarketPrice: 0 }) }))
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(brief.holdings).toHaveLength(3)
    expect(brief.dataQuality).toBe('partial')
    expect(brief.dataQualityNote).toBe(`Not reported by Yahoo Finance: price of ${second}, price of ${fourth}.`)
  })

  it('each row goes to its own symbol, whatever the order of the answer', async () => {
    const symbols = SECTORS.find((s) => s.slug === 'technology')!
    const priceOf = (symbol: string) => 100 + [symbols.etf, ...symbols.topHoldings].indexOf(symbol)
    const brief = await buildSectorBrief('technology', { ...healthyFetchers(), quotes: async (asked) => [...asked].reverse().map((symbol) => ({ ...QUOTE, symbol, regularMarketPrice: priceOf(symbol) })) }) as SectorBrief
    expect(brief.price).toBe(100)
    expect(brief.holdings.map(({ price }) => price)).toEqual([101, 102, 103, 104, 105])
  })

  it('dates each headline from providerPublishTime', async () => {
    const brief = await buildSectorBrief('technology', healthyFetchers()) as SectorBrief
    expect(brief.news[0].publishedAt).toBe('2026-08-14T18:00:00.000Z')
  })

  it('trailing P/E reads as a ratio, not a price', async () => {
    const brief = await buildSectorBrief('technology', healthyFetchers()) as SectorBrief
    const pe = brief.signals.find(s => s.key === 'Trailing P/E')
    expect(pe?.value).toBe('31.2×')
  })

  it.each([
    [210, '19.2% below its 52-week high'],
    [250.5, '3.7% below its 52-week high'],
    [259.95, 'at its 52-week high'],
    [260, 'at its 52-week high'],
    [261, 'at its 52-week high'],
  ])('at %d under a high of 260 the range reads "%s"', async (regularMarketPrice, text) => {
    const fetchers = { ...healthyFetchers(), quotes: async (symbols: string[]) => symbols.map((symbol) => ({ ...QUOTE, symbol, regularMarketPrice })) }
    const brief = await buildSectorBrief('technology', fetchers) as SectorBrief
    expect(brief.signals.find((s) => s.key === '52W Range Position')?.value).toBe(text)
    expect(brief.summary).toContain(`Trading ${text}.`)
  })
})

// ─── getSectorBriefSafe ───────────────────────────────────────────────────────

describe('getSectorBriefSafe — the crash class from UX-26b', () => {
  it('RESOLVES to null when the builder throws (it must never reject)', async () => {
    // The old page wrote `return res.json()` inside a try/catch. An async
    // function returns before the catch can apply to the returned promise, so
    // that rejection escaped and crashed the server render. `return await`
    // inside the try is what makes this pass.
    await expect(getSectorBriefSafe('technology', explodingFetchers())).resolves.toBeNull()
  })

  it('still returns null for an unknown slug', async () => {
    await expect(getSectorBriefSafe('nope', healthyFetchers())).resolves.toBeNull()
  })

  it('passes a healthy brief straight through', async () => {
    const brief = await getSectorBriefSafe('energy', healthyFetchers())
    expect(brief?.sector).toBe('energy')
  })
})

// ─── getAllSectorBriefs ───────────────────────────────────────────────────────

describe('getAllSectorBriefs', () => {
  it('builds one brief per sector, sorted by holdings average change', async () => {
    const { briefs, failedSlugs } = await getAllSectorBriefs(healthyFetchers())
    expect(briefs).toHaveLength(SECTORS.length)
    expect(failedSlugs).toEqual([])
    const changes = briefs.map(b => b.holdingsAvgChange ?? -Infinity)
    expect([...changes].sort((a, b) => b - a)).toEqual(changes)
  })

  it('never rejects — a throwing builder lands in failedSlugs instead', async () => {
    const { briefs, failedSlugs } = await getAllSectorBriefs(explodingFetchers())
    expect(briefs).toEqual([])
    expect(failedSlugs).toEqual(SECTORS.map(s => s.slug))
  })

  it('a dead provider yields full briefs marked unavailable, not failures', async () => {
    const { briefs, failedSlugs } = await getAllSectorBriefs(deadFetchers())
    expect(failedSlugs).toEqual([])
    expect(briefs).toHaveLength(SECTORS.length)
    expect(briefs.every(b => b.dataQuality === 'unavailable')).toBe(true)
  })
})

// ─── aggregateDataQuality ─────────────────────────────────────────────────────

describe('aggregateDataQuality — what the header pill renders', () => {
  const at = (q: SectorBrief['dataQuality']) => ({ dataQuality: q }) as SectorBrief

  it('is live only when every brief is live', () => {
    expect(aggregateDataQuality([at('complete'), at('complete')])).toBe('complete')
  })

  it('degrades to partial on any partial brief', () => {
    expect(aggregateDataQuality([at('complete'), at('partial')])).toBe('partial')
  })

  it('degrades to unavailable on any unavailable brief', () => {
    expect(aggregateDataQuality([at('complete'), at('partial'), at('unavailable')])).toBe('unavailable')
  })

  it('treats an empty list as unavailable — never as live', () => {
    expect(aggregateDataQuality([])).toBe('unavailable')
  })
})

describe('briefsHealth — the pill reads BOTH failure axes', () => {
  const at = (q: SectorBrief['dataQuality']) => ({ dataQuality: q }) as SectorBrief

  it('is live only when everything built and every brief is live', () => {
    expect(briefsHealth([at('complete'), at('complete')], [])).toBe('complete')
  })

  it('is NEVER live while any brief failed to build', () => {
    // The trap: aggregateDataQuality only sees briefs that SUCCEEDED, so five
    // live briefs plus six builder throws would render the green "Live data
    // from Yahoo Finance" pill directly above "6 briefs could not be built".
    expect(briefsHealth([at('complete'), at('complete')], ['energy'])).toBe('internal')
    expect(briefsHealth([at('complete')], ['energy', 'utilities'])).not.toBe('complete')
  })

  it('reports an internal failure rather than blaming the provider', () => {
    // Total builder failure: zero briefs. Without the failedSlugs axis this
    // would report 'unavailable', i.e. "Yahoo is down" for our own bug.
    expect(briefsHealth([], ['energy', 'technology'])).toBe('internal')
  })

  it('an internal failure outranks a degraded provider', () => {
    expect(briefsHealth([at('unavailable')], ['energy'])).toBe('internal')
    expect(briefsHealth([at('partial')], ['energy'])).toBe('internal')
  })

  it('falls through to provider quality when everything built', () => {
    expect(briefsHealth([at('complete'), at('partial')], [])).toBe('partial')
    expect(briefsHealth([at('unavailable')], [])).toBe('unavailable')
  })
})
