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
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'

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
import { formatLocalDateTime } from '@/lib/format'

const optionsPanel = () => screen.queryByRole('tabpanel', { name: 'Options' })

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

async function showOptions(payload: unknown) {
  const storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', SilentEventSource)
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(String(url).startsWith('/api/options/') ? json(payload) : json({}))))

  const { default: StockPage } = await import('@/app/stock/[ticker]/page')
  await act(async () => {
    render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker: 'TEST' })} /></Suspense>)
  })
  await waitFor(() => screen.getByRole('tab', { name: 'Options' }))
  await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'Options' })) })

  await waitFor(() => expect(document.body.textContent).toContain('P/C Vol Ratio:'))
}

describe('/stock/[ticker] Options tab — what the page renders', () => {
  it('each put/call ratio has its own figure, or its own reason (Q-305)', async () => {
    const payload = await routePayload()
    const sentiment = { maxPain: 100, putCallVolumeRatio: 0.25, putCallVolumeRatioReason: null, putCallOiRatio: 0.75, putCallOiRatioReason: null }
    await showOptions({ ...payload, sentiment })
    expect(document.body.textContent).toContain('P/C Vol Ratio: 0.25P/C OI Ratio: 0.75')
    cleanup()
    await showOptions({ ...payload, sentiment: { maxPain: 100, putCallVolumeRatio: null, putCallVolumeRatioReason: 'no_volume', putCallOiRatio: null, putCallOiRatioReason: 'no_call_oi' } })
    expect(document.body.textContent).toContain('P/C Vol Ratio: — (nothing traded in the latest session)P/C OI Ratio: — (no open calls)')
  })

  it('renders "—" for a null P/C volume ratio and no BULLISH / BEARISH anywhere', async () => {
    const payload = await routePayload()
    await showOptions(payload)
    await waitFor(() => expect(screen.getByText('Unusual Flow Scanner')).toBeInTheDocument())
    await waitFor(() => expect(document.body.textContent).toContain('TESTP95'))
    // Red-team R2: scoped to the options panel, case-insensitive. The Dark
    // Pool panel's synthetic "Bullish Prints" (Q-089) is another tab's
    // content and out of scope; an upper-case-only page-wide pattern let a
    // per-row 'Bullish' / 'Bearish' in FlowScanner through.
    const panel = optionsPanel()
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
  // Yahoo has options for ^SPX, ^NDX and ^VIX, so an index is not said to have none.
  it.each([
    ['TEST.L', 'No options data available for TEST.L.'], ['^TEST', 'This page does not show options for an index.'],
  ])('%s: "%s", instead of an empty table, a total of 0, a price in dollars or an error', async (ticker, says) => {
    // What Yahoo answers for a London share. For an index we do not ask.
    optionsMock.mockResolvedValue({ underlyingSymbol: ticker, quote: { regularMarketPrice: 300, currency: 'GBp' }, expirationDates: [], options: [] })
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('EventSource', SilentEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).startsWith('/api/options/')
      ? GET(new Request(`http://localhost${url}`), { params: Promise.resolve({ ticker }) })
      : Promise.resolve(json({}))))
    const { default: StockPage } = await import('@/app/stock/[ticker]/page')
    await act(async () => {
      render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker })} /></Suspense>)
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Options' }))
    await waitFor(() => expect(screen.getByText(says)).toBeInTheDocument())
    expect(document.body.textContent).not.toMatch(/Spot:|Gamma Exposure|Max Pain/)
  })
})

describe('stock page options tab — choosing an expiry (Q-237)', () => {
  const EXPIRIES = Array.from({ length: 10 }, (_, i) => new Date(`20${40 + i}-01-15T00:00:00Z`))
  const day = (i: number) => EXPIRIES[i].toISOString().slice(0, 10)
  /** Yahoo holds the contracts of one expiry per answer: the first, or the one asked for. Strike 200 + index. */
  const vendor = (_symbol: string, { date }: { date?: Date } = {}) => {
    const expiration = date ?? EXPIRIES[0]
    const i = EXPIRIES.findIndex((d) => d.getTime() === expiration.getTime())
    const row = { contractSymbol: `C${i}`, strike: 200 + i, lastPrice: 1, volume: 500, openInterest: 50, bid: 40, ask: 41, expiration, lastTradeDate: new Date() }
    return Promise.resolve({
      underlyingSymbol: 'TEST', quote: { regularMarketPrice: 190 }, expirationDates: EXPIRIES,
      options: [{ expirationDate: expiration, calls: i < 0 ? [] : [row], puts: i < 0 ? [] : [{ ...row, contractSymbol: `P${i}`, openInterest: 20 }] }],
    })
  }
  const ask = (query: string) => GET(new Request(`http://localhost/api/options/TEST${query}`), { params: Promise.resolve({ ticker: 'TEST' }) })
  const strikes = () => optionsPanel()?.querySelector('table')?.textContent ?? ''
  const pressed = () => screen.getAllByRole('button', { name: /^Show expiry/, pressed: true }).map((b) => b.textContent)
  const choose = (i: number) => act(async () => { fireEvent.click(screen.getByRole('button', { name: `Show expiry ${day(i)}` })) })

  async function openTab(answer: (query: string) => Promise<Response> = ask, ready = () => expect(strikes()).toContain('200')) {
    optionsMock.mockImplementation(vendor)
    const asked: string[] = []
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('EventSource', SilentEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (!String(url).startsWith('/api/options/TEST')) return Promise.resolve(json({}))
      const query = String(url).slice('/api/options/TEST'.length)
      asked.push(query)
      return answer(query)
    }))
    const { default: StockPage } = await import('@/app/stock/[ticker]/page')
    await act(async () => {
      render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker: 'TEST' })} /></Suspense>)
    })
    expect(asked).toEqual([])
    fireEvent.click(screen.getByRole('tab', { name: 'Options' }))
    await waitFor(ready)
    return asked
  }

  it('loads the contracts of that expiry, for the whole panel', async () => {
    const asked = await openTab()
    expect(pressed()).toEqual([day(0)])
    await choose(3)
    await waitFor(() => expect(strikes()).toContain('203'))
    expect(strikes()).not.toContain('200')
    expect(pressed()).toEqual([day(3)])
    expect(asked).toEqual(['?date=', `?date=${day(3)}`])
    const panel = optionsPanel()!.textContent!
    expect(panel).toMatch(/GEX for the expiry chosen above only/)
    expect(panel).not.toMatch(/front expiry/)
  })

  it('gamma, max pain and unusual volume follow the chosen expiry too', async () => {
    await openTab()
    const cards = (strike: number) => {
      const card = (title: string) => screen.getByRole('heading', { name: title }).parentElement!.textContent
      expect(card('Gamma Exposure (GEX)')).toContain(`Spot:$190.00${strike}+`)
      expect(card('Max Pain')).toContain(`Max Pain$${strike}.00`)
      expect(card('Unusual Flow Scanner')).toContain(`CALL$${strike}`)
    }
    cards(200)
    await choose(3)
    await waitFor(() => expect(strikes()).toContain('203'))
    cards(203)
  })

  it('says that it is loading, and keeps the old contracts under their own date until then', async () => {
    let deliver = () => {}
    await openTab((query) => query !== '?date=' ? new Promise((resolve) => { deliver = () => void ask(query).then(resolve) }) : ask(query))
    await choose(1)
    expect(screen.getByText(`Loading ${day(1)}…`)).toBeInTheDocument()
    expect(screen.queryByText('Loading options chain…')).toBeNull()
    expect(strikes()).toContain('200')
    expect(pressed()).toEqual([day(0)])
    await act(async () => { deliver() })
    await waitFor(() => expect(pressed()).toEqual([day(1)]))
    expect(screen.queryByText(/^Loading/)).toBeNull()
  })

  it('when it fails, says so and names the expiry still shown; a second click asks again', async () => {
    let broken = true
    const asked = await openTab((query) => query !== '?date=' && broken ? Promise.resolve(new Response('{}', { status: 502 })) : ask(query))
    await choose(1)
    await waitFor(() => expect(screen.getByText(`${day(1)} failed to load (server error 502). Still showing ${day(0)}.`)).toBeInTheDocument())
    expect(strikes()).toContain('200')
    broken = false
    await choose(1)
    await waitFor(() => expect(strikes()).toContain('201'))
    expect(screen.queryByText(/failed to load/)).toBeNull()
    expect(asked).toHaveLength(3)
  })

  it('the last click wins, whichever answer comes first', async () => {
    const late: (() => void)[] = []
    await openTab((query) => query === `?date=${day(1)}` ? new Promise((resolve) => { late.push(() => void ask(query).then(resolve)) }) : ask(query))
    await choose(1)
    await choose(2)
    await waitFor(() => expect(strikes()).toContain('202'))
    await act(async () => { late.forEach((f) => f()); await new Promise((r) => setTimeout(r, 20)) })
    expect(strikes()).toContain('202')
    expect(pressed()).toEqual([day(2)])
  })

  it('a chosen expiry stays in sight when the list is folded', async () => {
    await openTab()
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    await choose(9)
    await waitFor(() => expect(strikes()).toContain('209'))
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(pressed()).toEqual([day(9)])
    expect(screen.getByRole('button', { name: 'Show 1 more' })).toBeInTheDocument()
  })

  /** Moves the clock on and says the page is in view again, which makes a renewal due (Q-263). */
  const later = async (minutes: number) => {
    const now = Date.now() + minutes * 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    onTestFinished(() => { clock.mockRestore() })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  const banner = () => screen.getByText(/^Fetched /).parentElement!

  it('says when the figures were fetched, and renews them with that time (Q-263)', async () => {
    let n = 0
    const asked = await openTab(async (query) => json({ ...await (await ask(query)).json(), underlyingPrice: 190 + n, fetchedAt: `2040-01-02T0${3 + n++}:04:05Z` }))
    await waitFor(() => expect(banner()).toHaveTextContent(`Fetched ${formatLocalDateTime('2040-01-02T03:04:05Z')}. The panel asks again every 5 minutes while this tab is open.`))
    expect(optionsPanel()).toHaveTextContent('Spot:$190.00')
    await later(6)
    await waitFor(() => expect(banner()).toHaveTextContent(`Fetched ${formatLocalDateTime('2040-01-02T04:04:05Z')}.`))
    expect(optionsPanel()).toHaveTextContent('Spot:$191.00')
    expect(asked).toEqual(['?date=', '?date='])
    // A screen reader hears of a failure, not of every renewal.
    expect(screen.getByTestId('options-notice')).toHaveAttribute('role', 'status')
    expect(banner().closest('[role=status], [aria-live]')).toBeNull()
  })

  it('a first load that fails is said, and nothing seems to load any more (Q-263)', async () => {
    await openTab(async () => new Response('{}', { status: 503 }), () => expect(screen.getByTestId('options-error')).toHaveTextContent('Options data failed to load (server error 503).'))
    expect(screen.queryByText(/Loading options chain/)).toBeNull()
  })

  it('a renewal that fails leaves the figures and their time, and says so (Q-263)', async () => {
    const payload = { ...await (async () => { optionsMock.mockImplementation(vendor); return (await ask('')).json() })(), fetchedAt: '2040-01-02T03:04:05Z' }
    let n = 0
    await openTab(async () => n++ ? new Response('{}', { status: 503 }) : json(payload))
    expect(screen.getByTestId('options-notice')).toBeEmptyDOMElement()
    await later(6)
    await waitFor(() => expect(screen.getByTestId('options-notice')).toHaveTextContent('Newer figures failed to load (server error 503). These are the last ones that arrived.'))
    expect(banner()).toHaveTextContent(`Fetched ${formatLocalDateTime('2040-01-02T03:04:05Z')}.`)
    expect(strikes()).toContain('200')
  })

  it('the nearest expiry is another one: it is shown, and that is said (Q-263)', async () => {
    let n = 0
    await openTab(async (query) => json({ ...await (await ask(n++ ? `?date=${day(1)}` : query)).json(), fetchedAt: `2040-01-02T0${n}:04:05Z` }))
    await later(6)
    await waitFor(() => expect(strikes()).toContain('201'))
    expect(pressed()).toEqual([day(1)])
    expect(screen.getByTestId('options-notice').textContent).toBe(`The panel moved from the expiry ${day(0)} to ${day(1)}.`)
  })

  it('the chosen expiry is gone from the list: the nearest one is shown, and both are said (Q-263)', async () => {
    let n = 0
    await openTab(async (query) => {
      if (n++ > 1 && query === `?date=${day(1)}`) return new Response('{}', { status: 404 })
      const answer = await (await ask(query)).json()
      return json({ ...answer, fetchedAt: `2040-01-02T0${n}:04:05Z`, expirationDates: answer.expirationDates.filter((_: string, k: number) => n < 3 || k !== 1) })
    })
    fireEvent.click(screen.getByRole('button', { name: `Show expiry ${day(1)}` }))
    await waitFor(() => expect(pressed()).toEqual([day(1)]))
    await later(6)
    await waitFor(() => expect(pressed()).toEqual([day(0)]))
    expect(screen.getByTestId('options-notice').textContent).toBe(`The vendor's list did not hold the expiry ${day(1)} any more. The panel moved from the expiry ${day(1)} to ${day(0)}.`)
  })

  it.each([['?date=tomorrow', 400], ['?date=2040-13-45', 400], ['?date=', 200], ['', 200], ['?date=2040-01-16', 404], [`?date=2041-01-15`, 200]])('/api/options%s answers %i', async (query, status) => {
    optionsMock.mockImplementation(vendor)
    expect((await ask(query)).status).toBe(status)
  })

  it('a listed expiry without contracts keeps its date', async () => {
    optionsMock.mockResolvedValue({ underlyingSymbol: 'TEST', quote: { regularMarketPrice: 190 }, expirationDates: EXPIRIES, options: [] })
    expect(await (await ask(`?date=${day(2)}`)).json()).toMatchObject({ currentExpiry: EXPIRIES[2].toISOString(), calls: [], puts: [] })
    expect(await (await ask('')).json()).toMatchObject({ currentExpiry: null })
  })
})
