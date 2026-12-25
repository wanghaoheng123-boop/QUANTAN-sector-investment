import { describe, it, expect, vi } from 'vitest'
import { mergeYahooAndBloomberg, type YahooQuoteLike } from '@/lib/data/mergeQuotes'
import type { BloombergQuoteNormalized } from '@/lib/data/bloomberg/bridgeClient'

const yahoo = (overrides: Partial<YahooQuoteLike> = {}): YahooQuoteLike => ({
  ticker: 'AAPL',
  price: 200,
  change: 1,
  changePct: 0.5,
  volume: 1_000_000,
  high52w: 250,
  low52w: 150,
  pe: 30,
  marketCap: '3.5T',
  currency: 'USD',
  quoteTime: '2026-05-07T15:30:00.000Z',
  marketOpen: true,
  calendar: 'us-equity',
  timeZone: 'America/New_York',
  ...overrides,
})

const bb = (overrides: Partial<BloombergQuoteNormalized> = {}): BloombergQuoteNormalized => ({
  ticker: 'AAPL',
  // Q-129: the bridge's OWN clock. Default null — a bridge that supplies no
  // usable time is the common case, and the merge must not paper over it.
  quoteTime: null,
  price: 201,
  change: 2,
  changePct: 1.0,
  volume: 2_000_000,
  high52w: 260,
  low52w: 155,
  pe: 31,
  marketCap: '3.6T',
  bid: 200.99,
  ask: 201.01,
  dataSource: 'bloomberg' as const,
  ...overrides,
})

describe('mergeYahooAndBloomberg', () => {
  it('returns yahoo-only when bloomberg is null', () => {
    const out = mergeYahooAndBloomberg([yahoo()], null)
    expect(out).toHaveLength(1)
    expect(out[0].dataSource).toBe('yahoo')
    expect(out[0].price).toBe(200)
  })

  it('returns yahoo-only when bloomberg map is empty', () => {
    const out = mergeYahooAndBloomberg([yahoo()], new Map())
    expect(out[0].dataSource).toBe('yahoo')
  })

  it('uses bloomberg primary fields when bridge has the ticker', () => {
    const bbMap = new Map([['AAPL', bb()]])
    const out = mergeYahooAndBloomberg([yahoo()], bbMap)
    expect(out[0].dataSource).toBe('bloomberg')
    expect(out[0].price).toBe(201)
    expect(out[0].change).toBe(2)
    expect(out[0].bid).toBe(200.99)
    expect(out[0].ask).toBe(201.01)
  })

  /**
   * Q-129. This block replaces a test named
   *   "keeps yahoo quoteTime even when bloomberg-sourced (bridge does not provide it)"
   * which asserted `quoteTime === yahoo's time` on a Bloomberg-priced row and
   * passed for as long as the defect existed. Its parenthetical was the whole
   * problem: because the bridge supplied no time, Yahoo's was borrowed rather
   * than the row being marked unknown — so the suite PINNED the defect in
   * place and named it approvingly. The bridge now carries its own clock.
   */
  it('a bloomberg-priced row carries the BLOOMBERG timestamp, never yahoo\'s', () => {
    const bbMap = new Map([['AAPL', bb({ quoteTime: '2026-05-01T10:00:00.000Z' })]])
    const out = mergeYahooAndBloomberg([yahoo({ quoteTime: '2026-05-07T15:30:00.000Z' })], bbMap)
    expect(out[0].dataSource).toBe('bloomberg')
    expect(out[0].quoteTime).toBe('2026-05-01T10:00:00.000Z')
  })

  it('a bloomberg price with no usable time is MISSING, not yahoo-stamped', () => {
    const bbMap = new Map([['AAPL', bb({ quoteTime: null })]])
    const out = mergeYahooAndBloomberg([yahoo({ quoteTime: '2026-05-07T15:30:00.000Z' })], bbMap)
    expect(out[0].price).toBe(201)
    expect(out[0].dataSource).toBe('bloomberg')
    expect(out[0].quoteTime).toBeNull()
  })

  it('THE REPORTED SCENARIO: a stalled bridge beside fresh yahoo data', () => {
    // Q-129's reproduction. Previously emitted price=100 with Yahoo's
    // 2026-09-16 stamp and dataSource='bloomberg' — a six-day-old price
    // presented under a different vendor's clock.
    const bbMap = new Map([['AAPL', bb({ price: 100, quoteTime: '2026-09-10T14:00:00.000Z' })]])
    const out = mergeYahooAndBloomberg(
      [yahoo({ price: 200, quoteTime: '2026-09-16T14:00:00.000Z' })], bbMap)
    expect(out[0].price).toBe(100)
    expect(out[0].quoteTime).toBe('2026-09-10T14:00:00.000Z')
    expect(out[0].quoteTime).not.toBe('2026-09-16T14:00:00.000Z')
  })

  it('a bloomberg-only row also carries its own time (it carried none at all before)', () => {
    const bbMap = new Map([['MSFT', bb({ ticker: 'MSFT', quoteTime: '2026-05-02T09:00:00.000Z' })]])
    const out = mergeYahooAndBloomberg([], bbMap)
    expect(out[0].ticker).toBe('MSFT')
    expect(out[0].quoteTime).toBe('2026-05-02T09:00:00.000Z')
  })

  it('falls back to yahoo for missing bloomberg fields (volume, 52w, pe, marketCap)', () => {
    const bbMap = new Map([
      ['AAPL', bb({ volume: null, high52w: null, low52w: null, pe: null, marketCap: 'N/A' })],
    ])
    const out = mergeYahooAndBloomberg([yahoo()], bbMap)
    // Bloomberg primary numeric fields override price/change/changePct,
    // but missing optional fields fall back to yahoo.
    expect(out[0].volume).toBe(1_000_000) // yahoo
    expect(out[0].high52w).toBe(250)
    expect(out[0].marketCap).toBe('3.5T')
  })

  it('appends bloomberg-only tickers (no yahoo counterpart)', () => {
    const bbMap = new Map([['MSFT', bb({ ticker: 'MSFT', price: 400 })]])
    const out = mergeYahooAndBloomberg([yahoo()], bbMap)
    expect(out).toHaveLength(2)
    const symbols = out.map((q) => q.ticker).sort()
    expect(symbols).toEqual(['AAPL', 'MSFT'])
    const msft = out.find((q) => q.ticker === 'MSFT')!
    expect(msft.dataSource).toBe('bloomberg')
    expect(msft.price).toBe(400)
  })

  it('does not duplicate when ticker is in both yahoo and bloomberg', () => {
    const bbMap = new Map([['AAPL', bb()]])
    const out = mergeYahooAndBloomberg([yahoo()], bbMap)
    expect(out.filter((q) => q.ticker === 'AAPL')).toHaveLength(1)
  })

  // F4.2 (Phase 13 S2): per-field provenance for institutional audit trail
  describe('field-level provenance (F4.2)', () => {
    it('all-yahoo provenance when bridge unavailable', () => {
      const out = mergeYahooAndBloomberg([yahoo()], null)
      expect(out[0].provenance).toBeDefined()
      expect(out[0].provenance!.price).toBe('yahoo')
      expect(out[0].provenance!.volume).toBe('yahoo')
      expect(out[0].provenance!.marketCap).toBe('yahoo')
    })

    it('all-bloomberg provenance when bridge has full data', () => {
      const bbMap = new Map([['AAPL', bb()]])
      const out = mergeYahooAndBloomberg([yahoo()], bbMap)
      expect(out[0].provenance).toBeDefined()
      expect(out[0].provenance!.price).toBe('bloomberg')
      expect(out[0].provenance!.volume).toBe('bloomberg')
      expect(out[0].provenance!.marketCap).toBe('bloomberg')
      expect(out[0].provenance!.bid).toBe('bloomberg')
      expect(out[0].provenance!.ask).toBe('bloomberg')
    })

    it('mixed provenance — bb price/change but yahoo fallback for missing volume', () => {
      const bbMap = new Map([
        ['AAPL', bb({ volume: null, high52w: null, marketCap: 'N/A' })],
      ])
      const out = mergeYahooAndBloomberg([yahoo()], bbMap)
      expect(out[0].provenance!.price).toBe('bloomberg')
      expect(out[0].provenance!.change).toBe('bloomberg')
      expect(out[0].provenance!.volume).toBe('yahoo')   // bb null → yahoo
      expect(out[0].provenance!.high52w).toBe('yahoo')
      expect(out[0].provenance!.marketCap).toBe('yahoo')
      expect(out[0].provenance!.pe).toBe('bloomberg')   // bb non-zero
    })

    it('bid/ask provenance undefined when bridge has no bid/ask', () => {
      const bbMap = new Map([['AAPL', bb({ bid: undefined, ask: undefined })]])
      const out = mergeYahooAndBloomberg([yahoo()], bbMap)
      expect(out[0].provenance!.bid).toBeUndefined()
      expect(out[0].provenance!.ask).toBeUndefined()
    })

    it('bloomberg-only ticker has all-bloomberg provenance (no yahoo counterpart)', () => {
      const bbMap = new Map([['MSFT', bb({ ticker: 'MSFT' })]])
      const out = mergeYahooAndBloomberg([yahoo()], bbMap)
      const msft = out.find((q) => q.ticker === 'MSFT')!
      expect(msft.provenance!.price).toBe('bloomberg')
      expect(msft.provenance!.volume).toBe('bloomberg')
    })
  })

  /**
   * Phase 13 S2 audit — pin the documented contract for the (admittedly
   * ambiguous) zero-volume semantic. The Bloomberg-bridge `num()` helper
   * coerces ALL missing values to 0, so Bloomberg's 0 can mean either
   * "halted/no trades" OR "field absent from upstream." The merge falls
   * through to Yahoo on Bloomberg 0 — the conservative choice — and the
   * provenance tracker labels the resulting value 'yahoo' to maintain
   * caller-visible consistency.
   *
   * This test pins the contract so a future "tighten to ?? semantics"
   * change has to be made deliberately, not accidentally.
   */
  // Q145-R3: the bridge used to turn every missing field into 0, so these
  // tests pinned "0 means absent". It now says null, so null falls through and
  // a genuine Bloomberg 0 (zero volume in a halt) is Bloomberg's.
  describe('Bloomberg null vs zero', () => {
    it('bb.volume = null falls through to yahoo.volume AND provenance.volume = yahoo', () => {
      const y = yahoo({ volume: 5_000_000 })
      const out = mergeYahooAndBloomberg([y], new Map([['AAPL', bb({ volume: null })]]))
      expect(out[0].volume).toBe(5_000_000)
      expect(out[0].provenance!.volume).toBe('yahoo')
    })

    it('a genuine bb.volume = 0 is kept, and attributed to Bloomberg', () => {
      const out = mergeYahooAndBloomberg([yahoo({ volume: 5_000_000 })], new Map([['AAPL', bb({ volume: 0 })]]))
      expect(out[0].volume).toBe(0)
      expect(out[0].provenance!.volume).toBe('bloomberg')
    })

    it('bb.high52w = null → uses yahoo.high52w; same for low52w, pe', () => {
      const y = yahoo({ high52w: 200, low52w: 100, pe: 25 })
      const out = mergeYahooAndBloomberg([y], new Map([['AAPL', bb({ high52w: null, low52w: null, pe: null })]]))
      expect(out[0]).toMatchObject({ high52w: 200, low52w: 100, pe: 25 })
      expect(out[0].provenance).toMatchObject({ high52w: 'yahoo', low52w: 'yahoo', pe: 'yahoo' })
    })

    it('a bridge row with no change does not overwrite Yahoo\'s real change with 0.00% (Q145-R3)', () => {
      // Yahoo: 200, +2 → prior close 198. Bloomberg prices 201 and supplies no change:
      // the change is Bloomberg's price against Yahoo's reference close (R2-6).
      const y = yahoo({ price: 200, change: 2, changePct: 1.0101 })
      const out = mergeYahooAndBloomberg([y], new Map([['AAPL', bb({ price: 201, change: null, changePct: null })]]))
      expect(out[0]).toMatchObject({ price: 201, dataSource: 'bloomberg' })
      expect(out[0].change).toBeCloseTo(3, 10)
      expect(out[0].changePct).toBeCloseTo((3 / 198) * 100, 10)
      expect(out[0].provenance).toMatchObject({ price: 'bloomberg', change: 'yahoo', changePct: 'yahoo' })
    })

    it('the change pair comes from ONE vendor: a Bloomberg change is never paired with a Yahoo percent (Q145-R2-6)', () => {
      const y = yahoo({ price: 200, change: 5, changePct: 2.59 })
      const out = mergeYahooAndBloomberg([y], new Map([['AAPL', bb({ price: 201, change: -3, changePct: null })]]))
      expect(out[0].change).toBe(-3)
      expect(out[0].changePct).toBeCloseTo((-3 / 204) * 100, 10)
      expect(out[0].provenance).toMatchObject({ change: 'bloomberg', changePct: 'bloomberg' })
      // Neither vendor has a change: "—", not 0.
      const none = mergeYahooAndBloomberg([yahoo({ change: null, changePct: null })], new Map([['AAPL', bb({ change: null, changePct: null })]]))
      expect(none[0]).toMatchObject({ change: null, changePct: null })
    })

    it('a Bloomberg-only row with no change has a null change, not 0', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const out = mergeYahooAndBloomberg([], new Map([['MSFT', bb({ ticker: 'MSFT', change: null, changePct: null })]]))
      expect(out[0]).toMatchObject({ ticker: 'MSFT', change: null, changePct: null })
      expect(String(warn.mock.calls[0]?.[0])).toContain('"change"')
      warn.mockRestore()
    })

    it("bb.marketCap = 'N/A' falls through; non-'N/A' stays even if empty-string", () => {
      const y = yahoo({ marketCap: '3.2T' })
      const bbMapNA = new Map([['AAPL', bb({ marketCap: 'N/A' })]])
      expect(mergeYahooAndBloomberg([y], bbMapNA)[0].marketCap).toBe('3.2T')
      // Empty-string marketCap from bloomberg is NOT 'N/A' — it's used as-is.
      // (Documents the asymmetric treatment of marketCap vs numeric fields.)
      const bbMapEmpty = new Map([['AAPL', bb({ marketCap: '' })]])
      expect(mergeYahooAndBloomberg([y], bbMapEmpty)[0].marketCap).toBe('')
    })

    it('bb.price = 0 PRESERVED — price is the primary field, no fallback', () => {
      // Unlike every other field, the price never falls back: the row-level
      // dataSource = 'bloomberg' claim depends on bloomberg actually providing
      // the price. A bb.price = 0 is honored (extreme but legal in some
      // illiquid contracts).
      const y = yahoo({ price: 199.5 })
      const bbMap = new Map([['AAPL', bb({ price: 0 })]])
      const out = mergeYahooAndBloomberg([y], bbMap)
      expect(out[0].price).toBe(0)
      expect(out[0].provenance!.price).toBe('bloomberg')
    })
  })
})

// Q-195: the bridge sends no currency, and Yahoo's describes Yahoo's price.
describe('mergeYahooAndBloomberg — currency belongs to the vendor of the price', () => {
  const pence = yahoo({ currency: 'GBp' })

  it('a Yahoo-priced row keeps Yahoo\'s currency', () => {
    expect(mergeYahooAndBloomberg([pence], null)[0].currency).toBe('GBp')
    const other = new Map([['MSFT', bb({ ticker: 'MSFT' })]])
    expect(mergeYahooAndBloomberg([pence], other)[0]).toMatchObject({ ticker: 'AAPL', currency: 'GBp' })
  })

  it('a Bloomberg-priced row over a Yahoo row has no currency', () => {
    expect(mergeYahooAndBloomberg([pence], new Map([['AAPL', bb()]]))[0]).toMatchObject({ price: 201, currency: null })
  })

  it('a Bloomberg-only row has no currency', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const [row] = mergeYahooAndBloomberg([], new Map([['AAPL', bb()]]))
    warn.mockRestore()
    expect(row).toHaveProperty('currency', null)
  })
})

describe('the market a row trades on (Q-198)', () => {
  const tokyo = yahoo({ marketOpen: true, calendar: 'unknown', timeZone: 'Asia/Tokyo' })
  it.each([['Yahoo\'s price', null], ['Bloomberg\'s price', new Map([['AAPL', bb()]])]])('stays with %s', (_name, bloomberg) => {
    expect(mergeYahooAndBloomberg([tokyo], bloomberg)[0]).toMatchObject({ marketOpen: true, calendar: 'unknown', timeZone: 'Asia/Tokyo' })
  })

  it('is not known for a row only Bloomberg priced', () => {
    expect(mergeYahooAndBloomberg([], new Map([['AAPL', bb()]]))[0]).toMatchObject({ marketOpen: null, calendar: 'unknown', timeZone: null })
  })
})
