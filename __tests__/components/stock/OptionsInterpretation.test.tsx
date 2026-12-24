// @vitest-environment jsdom
/**
 * Q-165 — the options panel end to end: the REAL route handler, fed a mocked
 * Yahoo chain through the REAL `fetchOptionsChain`, rendered by the REAL
 * /stock page.
 *
 * Why end to end:
 *  - DV-4: `putCallRatio` returned the sentinel 99 on zero call volume, and the
 *    page's `Number.isFinite` guard — whose comment claimed it caught the
 *    sentinel — passed 99 straight through, so the page printed
 *    "P/C Vol Ratio: 99.00".
 *  - DV-1: a mid-filled put print was labelled BULLISH ("put sold"), and the
 *    page rendered BULLISH twice (row and aggregate).
 *  - DV-3: the zero-gamma level re-evaluates Γ from each contract's own
 *    σ, T, r and q. T and r are recomputed in gex.ts; only a chain enriched by
 *    the real `fetchOptionsChain` proves the two agree. If the chain's
 *    time-to-expiry convention moves (Q-166 / DV-2) and gex.ts does not,
 *    `zeroGammaReason` turns 'inputs_inconsistent' and this file fails.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { optionsMock, toast } = vi.hoisted(() => ({
  optionsMock: vi.fn(),
  toast: { toasts: [], showToast: () => {}, dismissToast: () => {} },
}))
vi.mock('yahoo-finance2', () => ({ default: class { options = optionsMock } }))
vi.mock('@/lib/api/rateLimit', () => ({ applyRateLimit: async () => null }))
vi.mock('@/hooks/useErrorToast', () => ({ useErrorToast: () => toast }))
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
  signIn: () => {}, signOut: () => {},
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('notFound') },
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}))

import { GET } from '@/app/api/options/[ticker]/route'

const DAY_MS = 24 * 60 * 60 * 1000

/** Yahoo-shaped chain: spot 100, one expiry 10 days out, no call volume. */
function yahooChain() {
  const expiration = new Date(Date.now() + 10 * DAY_MS)
  const row = (side: 'C' | 'P', strike: number, openInterest: number, volume: number) => ({
    contractSymbol: `TEST${side}${strike}`, strike, lastPrice: 1.05, change: 0, volume, openInterest,
    bid: 1.0, ask: 1.1, contractSize: 'REGULAR', expiration, lastTradeDate: new Date(), impliedVolatility: 0.3,
    inTheMoney: false,
  })
  const strikes = [85, 90, 95, 100, 105, 110, 115]
  return {
    underlyingSymbol: 'TEST',
    // A dividend-paying underlying: the chain prices with q, so gex.ts must too.
    quote: { regularMarketPrice: 100, dividendYield: 1.2 },
    expirationDates: [expiration],
    options: [{
      expirationDate: expiration,
      calls: strikes.map((k) => row('C', k, Math.round(800 * Math.exp(-((k - 105) ** 2) / 80)), 0)),
      // P95: 1000 contracts on OI 100, last at the mid of 1.00/1.10.
      puts: strikes.map((k) => row('P', k, k === 95 ? 100 : Math.round(1500 * Math.exp(-((k - 98) ** 2) / 30)), k === 95 ? 1000 : 0)),
    }],
  }
}

async function routePayload(): Promise<Record<string, unknown>> {
  optionsMock.mockResolvedValue(yahooChain())
  const res = await GET(new Request('http://localhost/api/options/TEST'), { params: Promise.resolve({ ticker: 'TEST' }) })
  expect(res.status).toBe(200)
  return res.json()
}

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k) },
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
  }
}

class SilentEventSource {
  onmessage = null; onerror = null; onopen = null; readyState = 1
  constructor(public url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('/api/options — the payload (real route, real chain enrichment)', () => {
  it('P/C volume ratio is null with a reason, not the 99 sentinel', async () => {
    const p = await routePayload()
    const s = p.sentiment as Record<string, unknown>
    expect(s.putCallVolumeRatio).toBeNull()
    expect(s.putCallVolumeRatioReason).toBe('no_call_volume')
    expect(typeof s.putCallOiRatio).toBe('number')
  })

  it('carries no flow direction label, per row or aggregate', async () => {
    const p = await routePayload()
    expect(JSON.stringify(p)).not.toMatch(/bullish|bearish/i)
    expect((p.sentiment as Record<string, unknown>).flowLabel).toBeUndefined()
    const flow = p.unusualFlow as Record<string, unknown>[]
    expect(flow).toHaveLength(1)
    expect(flow[0]).not.toHaveProperty('sentiment')
    expect(flow[0]).not.toHaveProperty('nearAsk')
  })

  it('the zero-gamma level is computed with the SAME T, r and q as the chain\'s gammas', async () => {
    const gex = (await routePayload()).gex as Record<string, unknown>
    // Reached and passed: a level, not merely "not refused". This fixture has
    // a crossing, so a null here means the consistency check (or anything
    // before it) refused the level.
    expect(gex.zeroGammaReason).toBeNull()
    expect(typeof gex.zeroGammaLevel).toBe('number')
    expect(Number.isFinite(gex.zeroGammaLevel)).toBe(true)
    expect(gex).not.toHaveProperty('flipPoint')
    expect(gex).not.toHaveProperty('flipPoints')
  })
})

describe('/stock/[ticker] Options tab — what the page renders', () => {
  it('renders "—" for a null P/C volume ratio and no BULLISH / BEARISH anywhere', async () => {
    const payload = await routePayload()
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    vi.stubGlobal('EventSource', SilentEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(String(url).startsWith('/api/options/') ? json(payload) : json({}))))

    const { default: StockPage } = await import('@/app/stock/[ticker]/page')
    await act(async () => {
      render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker: 'TEST' })} /></Suspense>)
    })
    await waitFor(() => expect(document.getElementById('tab-options')).not.toBeNull())
    await act(async () => { fireEvent.click(document.getElementById('tab-options')!) })

    await waitFor(() => expect(document.body.textContent).toContain('P/C Vol Ratio:'))
    await waitFor(() => expect(screen.getByText('Unusual Flow Scanner')).toBeInTheDocument())
    await waitFor(() => expect(document.body.textContent).toContain('TESTP95'))
    // Red-team R2: scoped to the options panel, case-insensitive. The Dark
    // Pool panel's synthetic "Bullish Prints" (Q-089) is another tab's
    // content and out of scope; an upper-case-only page-wide pattern let a
    // per-row 'Bullish' / 'Bearish' in FlowScanner through.
    const panel = document.getElementById('panel-options')
    expect(panel).not.toBeNull()
    const body = panel!.textContent ?? ''
    expect(body).toContain('TESTP95')
    // R4: the flow note's delay is the route's dataProvenance.delayedMinutes.
    const delay = (payload.dataProvenance as { delayedMinutes: number }).delayedMinutes
    expect(delay).toBeGreaterThan(0)
    expect(body).toContain(`Volume is the latest session's total as of the vendor's update, delayed by at least ${delay} minutes;`)
    expect(body).toMatch(/P\/C Vol Ratio:\s*—/)
    expect(body).not.toContain('99.00')
    expect(body).not.toMatch(/bullish|bearish/i)
  })
})

describe('stock page options tab — a security without options (Q-233)', () => {
  it('says so, instead of an empty table, a total of 0 and a price in dollars', async () => {
    // What Yahoo answers for a London share.
    optionsMock.mockResolvedValue({ underlyingSymbol: 'TEST.L', quote: { regularMarketPrice: 300, currency: 'GBp' }, expirationDates: [], options: [] })
    const res = await GET(new Request('http://localhost/api/options/TEST.L'), { params: Promise.resolve({ ticker: 'TEST.L' }) })
    const payload = await res.json()
    expect(payload.calls).toEqual([])
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('EventSource', SilentEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(String(url).startsWith('/api/options/') ? json(payload) : json({}))))
    const { default: StockPage } = await import('@/app/stock/[ticker]/page')
    await act(async () => {
      render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker: 'TEST.L' })} /></Suspense>)
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Options' }))
    await waitFor(() => expect(screen.getByText('No options data available for TEST.L.')).toBeInTheDocument())
    expect(document.body.textContent).not.toMatch(/Spot:|Gamma Exposure|Max Pain/)
  })
})
