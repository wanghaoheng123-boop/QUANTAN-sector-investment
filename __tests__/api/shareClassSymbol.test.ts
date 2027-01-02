/**
 * Q-186 — Yahoo spells a US share class with a hyphen (BRK-B); the site writes
 * BRK.B and sent that, so /stock/BRK.B had no price, chart or tabs.
 *
 * The route cases drive the real handler with the vendor library mocked and assert
 * the symbol SENT. COVERED is checked against the routes on disk, so a new
 * /[ticker] route fails until it has a case here.
 */
import { readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { normalizeTicker } from '@/lib/api/sanitize'
import { SECTORS } from '@/lib/sectors'
import { displayTicker } from '@/lib/tickerNormalize'

type Sent = { method: string; symbol: string }
const { sent } = vi.hoisted(() => ({ sent: [] as Sent[] }))

/** Invented prices. Only the symbols matter here. */
const __SYNTHETIC__quote = (symbol: string) => ({
  symbol, regularMarketPrice: 100, regularMarketChange: 1, regularMarketChangePercent: 1.01,
  regularMarketTime: new Date('2026-08-14T20:00:00Z'),
})
const __SYNTHETIC__bars = () => ({
  quotes: Array.from({ length: 300 }, (_, i) => ({
    date: new Date(Date.now() - (299 - i) * 86_400_000), open: 100, high: 101, low: 99, close: 100 + i * 0.1, volume: 1e6,
  })),
})

vi.mock('yahoo-finance2', () => {
  const record = (method: string, symbols: unknown) => {
    for (const symbol of [symbols].flat()) sent.push({ method, symbol: String(symbol) })
  }
  return {
    default: class YahooFinance {
      quote = async (s: string | string[]) => { record('quote', s); return Array.isArray(s) ? s.map(__SYNTHETIC__quote) : __SYNTHETIC__quote(s) }
      chart = async (s: string) => { record('chart', s); return __SYNTHETIC__bars() }
      quoteSummary = async (s: string) => { record('quoteSummary', s); return {} }
      options = async (s: string) => { record('options', s); return { underlyingSymbol: s, quote: __SYNTHETIC__quote(s), expirationDates: [], options: [] } }
      search = async (s: string) => { record('search', s); return { quotes: [], news: [] } }
    },
  }
})
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }))

const symbolsSent = (method: string) => sent.filter((s) => s.method === method).map((s) => s.symbol)
const url = (path: string) => new URL(path, 'http://localhost:3000')
const req = (path: string) => new NextRequest(url(path))

beforeEach(() => {
  sent.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

/** Read an SSE body until `event` arrives, then disconnect so no timer is left. */
async function readStream(run: (signal: AbortSignal) => Promise<Response>, event: string): Promise<Record<string, unknown>> {
  const client = new AbortController()
  const reader = (await run(client.signal)).body!.getReader()
  let text = ''
  try {
    for (let i = 0; i < 32; i++) {
      const { value, done } = await reader.read()
      if (done) break
      text += new TextDecoder().decode(value)
      const found = new RegExp(`event: ${event}\\ndata: (.*)\\n\\n`).exec(text)
      if (found) return JSON.parse(found[1]) as Record<string, unknown>
    }
  } finally {
    client.abort()
    await reader.cancel().catch(() => {})
  }
  throw new Error(`no ${event} event in: ${text}`)
}

describe('batch quote routes', () => {
  it('/api/prices: AAPL,BRK.B prices both, and BRK.B is asked for as BRK-B', async () => {
    const { GET } = await import('@/app/api/prices/route')
    const body = await (await GET(req('/api/prices?tickers=AAPL,BRK.B'))).json()
    expect(symbolsSent('quote')).toEqual(['AAPL', 'BRK-B'])
    expect(body.quotes.map((q: { ticker: string }) => q.ticker)).toEqual(['AAPL', 'BRK-B'])
    expect(body.unpriced).toEqual([])
  })

  it('/api/stream?tickers= asks for BRK-B', async () => {
    const { GET } = await import('@/app/api/stream/route')
    const quote = await readStream((signal) => GET(new Request(url('/api/stream?tickers=brk.b'), { signal })), 'quote')
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
    expect(quote.ticker).toBe('BRK-B')
  })
})

const COVERED = ['analytics', 'chart', 'conditional-vol', 'darkpool', 'fundamentals', 'ml', 'news/ticker', 'options', 'regime', 'stream', 'trading-agents']

describe('single-ticker routes', () => {
  it('every /[ticker] route on disk has a case below', () => {
    const onDisk = readdirSync('app/api', { recursive: true }).map(String)
      .filter((f) => f.endsWith('/[ticker]/route.ts')).map((f) => f.replace('/[ticker]/route.ts', '')).sort()
    expect(onDisk).toEqual(COVERED)
  })

  const params = { params: Promise.resolve({ ticker: 'brk.b' }) }

  it('/api/stream/[ticker]', async () => {
    const { GET } = await import('@/app/api/stream/[ticker]/route')
    const quote = await readStream((signal) => GET(new Request(url('/api/stream/brk.b'), { signal }), params), 'quote')
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
    expect(quote.price).toBe(100)
  })

  it('/api/chart/[ticker], and both spellings share one stored copy', async () => {
    const { GET } = await import('@/app/api/chart/[ticker]/route')
    const first = await (await GET(req('/api/chart/brk.b?range=1Y'), params)).json()
    expect(symbolsSent('chart')).toEqual(['BRK-B'])
    expect(first.candles.length).toBeGreaterThan(0)
    const second = await (await GET(req('/api/chart/BRK-B?range=1Y'), { params: Promise.resolve({ ticker: 'BRK-B' }) })).json()
    expect(second._cached).toBe(true)
  })

  it('/api/chart/M%26M.NS asks for M&M.NS (Q-221)', async () => {
    const { GET } = await import('@/app/api/chart/[ticker]/route')
    const res = await GET(req('/api/chart/M%26M.NS?range=1Y'), { params: Promise.resolve({ ticker: 'M%26M.NS' }) })
    expect(res.status).toBe(200)
    expect(symbolsSent('chart')).toEqual(['M&M.NS'])
  })

  it('/api/options/[ticker], through lib/options/chain', async () => {
    const { GET } = await import('@/app/api/options/[ticker]/route')
    expect((await GET(req('/api/options/brk.b'), params)).status).toBe(200)
    expect(sent).toEqual([{ method: 'options', symbol: 'BRK-B' }]) // the options answer holds the quote
  })

  it('/api/fundamentals/[ticker], and the Quant Lab title keeps our spelling', async () => {
    const { GET } = await import('@/app/api/fundamentals/[ticker]/route')
    const body = await (await GET(req('/api/fundamentals/brk.b'), params)).json()
    expect(body.narrative.name).toBe('BRK.B')
    expect(symbolsSent('quoteSummary')).toEqual(['BRK-B'])
    expect(symbolsSent('chart').sort()).toEqual(['BRK-B', 'SPY'])
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
  })

  it('/api/analytics/[ticker]', async () => {
    const { GET } = await import('@/app/api/analytics/[ticker]/route')
    await GET(req('/api/analytics/brk.b'), params)
    expect(symbolsSent('chart').sort()).toEqual(['BRK-B', 'SPY'])
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
  })

  it('/api/darkpool/[ticker]', async () => {
    const { GET } = await import('@/app/api/darkpool/[ticker]/route')
    await GET(req('/api/darkpool/brk.b'), params)
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
    expect(symbolsSent('quoteSummary')).toEqual(['BRK-B'])
  })

  it('/api/news/ticker/[ticker]', async () => {
    const { GET } = await import('@/app/api/news/ticker/[ticker]/route')
    await GET(req('/api/news/ticker/brk.b'), params)
    expect(symbolsSent('search')).toEqual(['BRK-B'])
  })

  it('/api/trading-agents/[ticker] and /api/ml/[ticker]: the sidecars read Yahoo too', async () => {
    vi.stubEnv('TRADING_AGENTS_BASE', 'http://127.0.0.1:9999')
    vi.stubEnv('QUANTAN_API_KEY', 'test-key')
    const fetchMock = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const agents = await import('@/app/api/trading-agents/[ticker]/route')
    await agents.GET(req('/api/trading-agents/brk.b'), params)
    await agents.POST(new NextRequest(url('/api/trading-agents/brk.b'), { method: 'POST', headers: { 'x-api-key': 'test-key' }, body: '{}' }), params)
    const ml = await import('@/app/api/ml/[ticker]/route')
    await ml.GET(req('/api/ml/brk.b'), params)
    expect(fetchMock.mock.calls.map(([u]) => new URL(String(u)).pathname))
      .toEqual(['/analyze/BRK-B/latest', '/analyze/BRK-B', '/health', '/predict/BRK-B'])
  })

  it('/api/regime/[ticker] and /api/conditional-vol/[ticker], through the model sidecar', async () => {
    vi.stubEnv('QUANT_FRAMEWORK_URL', 'http://127.0.0.1:9999')
    const fetchMock = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const regime = await import('@/app/api/regime/[ticker]/route')
    await regime.GET(req('/api/regime/brk.b'), params)
    const vol = await import('@/app/api/conditional-vol/[ticker]/route')
    await vol.GET(req('/api/conditional-vol/brk.b'), params)
    expect(fetchMock.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual(['/regime/BRK-B', '/garch/BRK-B'])
  })
})

describe('/api/search', () => {
  it('asks Yahoo for M&M.NS itself, and for no symbol when a name is typed (Q-221)', async () => {
    const { GET } = await import('@/app/api/search/route')
    expect((await (await GET(req('/api/search?q=m%26m.ns'))).json()).quotes[0].symbol).toBe('M&M.NS')
    expect(symbolsSent('quote')).toEqual(['M&M.NS'])
    await GET(req('/api/search?q=AT%26T'))
    expect(symbolsSent('quote')).toEqual(['M&M.NS'])
  })

  it('a typed BRK.B is looked up directly as BRK-B', async () => {
    const { GET } = await import('@/app/api/search/route')
    const body = await (await GET(req('/api/search?q=BRK.B'))).json()
    expect(symbolsSent('quote')).toEqual(['BRK-B'])
    expect(body.quotes[0].symbol).toBe('BRK-B')
  })
})

describe('the site\'s own symbol lists', () => {
  // Stated as "no dot", not as the rule restated: every holding is a US listing,
  // and a dot in what we send is a request for a foreign exchange.
  it.each(SECTORS.flatMap((s) => s.topHoldings))('%s (lib/sectors) is sent without a dot', (holding) => {
    expect(normalizeTicker(holding)).toMatch(/^[A-Z]+(-[A-Z])?$/)
    // The stock page finds its sector by this spelling.
    expect(displayTicker(holding)).toBe(holding)
  })

  it('a sector brief asks for every holding in Yahoo\'s spelling and keeps ours', async () => {
    const { buildSectorBrief } = await import('@/lib/briefs/sectorBrief')
    const brief = await buildSectorBrief('financials')
    expect(symbolsSent('quote')).toEqual(['XLF', 'BRK-B', 'JPM', 'V', 'MA', 'BAC'])
    expect(brief!.holdings.map((h) => h.ticker)).toEqual(['BRK.B', 'JPM', 'V', 'MA', 'BAC'])
  })

  // These two routes hold literal lists and do not normalise. This fails if a dotted
  // class is added where it is sent; /api/briefs sends the first 3 of each 5.
  it('/api/briefs and /api/news/[sector] send only spellings Yahoo uses', async () => {
    const briefs = await import('@/app/api/briefs/route')
    await briefs.GET(req('/api/briefs'))
    expect(symbolsSent('search')).toHaveLength(33)
    const news = await import('@/app/api/news/[sector]/route')
    for (const { slug } of SECTORS) await news.GET(req(`/api/news/${slug}`), { params: Promise.resolve({ sector: slug }) })
    expect(symbolsSent('search')).toHaveLength(33 + 55)
    for (const symbol of symbolsSent('search')) expect(normalizeTicker(symbol)).toBe(symbol)
  })
})
