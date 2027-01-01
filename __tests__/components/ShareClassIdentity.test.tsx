// @vitest-environment jsdom
/**
 * Q-186 — BRK.B and BRK-B are one security: one heading, one sector, one
 * watchlist entry, whichever spelling the address or the saved list uses.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Breadcrumbs from '@/components/Breadcrumbs'
import GlobalSearch from '@/components/GlobalSearch'
import WatchlistButton from '@/components/WatchlistButton'
import { useWatchlist } from '@/hooks/useWatchlist'
import { SECTORS } from '@/lib/sectors'

const { path, push } = vi.hoisted(() => ({ path: { current: '/' }, push: vi.fn() }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: () => {}, prefetch: () => {} }),
  usePathname: () => path.current,
  useSearchParams: () => new URLSearchParams(),
}))

class SilentEventSource {
  static urls: string[] = []
  onopen = null; onerror = null; readyState = 1
  constructor(url: string) { SilentEventSource.urls.push(url) }
  addEventListener() {}
  close() {}
}

const KEY = 'ag-watchlist-guest'
let store: Map<string, string>
let fetched: string[]
/** Set by a test: what /api/prices answers. Invented values. */
let __SYNTHETIC__quotes: unknown[]

beforeEach(() => {
  store = new Map()
  fetched = []
  __SYNTHETIC__quotes = []
  SilentEventSource.urls = []
  const storage = {
    get length() { return store.size },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => [...store.keys()][i] ?? null,
    removeItem: (k: string) => { store.delete(k) },
    setItem: (k: string, v: string) => { store.set(k, v) },
  }
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', SilentEventSource)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    fetched.push(String(url))
    return new Response(JSON.stringify(String(url).startsWith('/api/prices') ? { quotes: __SYNTHETIC__quotes, unpriced: [] } : {}))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function openStock(ticker: string) {
  const { default: StockPage } = await import('@/app/stock/[ticker]/page')
  await act(async () => {
    render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker })} /></Suspense>)
  })
}
const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const star = () => screen.getByRole('button', { name: /watchlist/i })
const saved = () => JSON.parse(store.get(KEY)!) as string[]

describe('/stock/[ticker]', () => {
  it.each(['brk.b', 'BRK.B', 'BRK-B', 'brk-b'])('/stock/%s: same heading, sector and price', async (ticker) => {
    __SYNTHETIC__quotes = [{ ticker: 'BRK-B', price: 100, change: 1, changePct: 1.01, marketCap: '1T', currency: 'USD' }]
    await openStock(ticker)
    expect(heading()).toBe('BRK.B')
    const financials = SECTORS.find((s) => s.slug === 'financials')!
    // The header tint is the sector colour; without a sector it is the default blue.
    expect(screen.getAllByText('BRK.B')[0].getAttribute('style')).toContain(rgb(financials.color))
    await waitFor(() => expect(document.body.textContent).toContain('(+1.01%)'))
  })

  it.each([['BRK.B', 'BRK-B'], ['BRK-B', 'BRK.B']])('/stock/%s shows an entry saved as %s, and removes it', async (ticker, savedAs) => {
    store.set(KEY, JSON.stringify(['AAPL', savedAs]))
    await openStock(ticker)
    await waitFor(() => expect(star()).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(star())
    expect(saved()).toEqual(['AAPL'])
  })

  // The dot is only safe to show when it still asks for the same security.
  // MKC.V would be read as Toronto Venture, so MKC-V keeps the spelling that works.
  it.each([['mkc-v', 'MKC-V'], ['vod.l', 'VOD.L'], ['btc-usd', 'BTC-USD'], ['bac-pl', 'BAC-PL'], ['vix', 'VIX'], ['nvda', 'NVDA']])(
    '/stock/%s is headed, and asks for, %s', async (ticker, expected) => {
      await openStock(ticker)
      expect(heading()).toBe(expected)
      expect(fetched).toContain(`/api/prices?tickers=${expected}`)
      expect(SilentEventSource.urls).toEqual([`/api/stream/${expected}`])
    })

  // Q-196. The browser writes = as %3D and ^ as %5E, and the search box links that way.
  it.each([['GC%3DF', 'GC=F'], ['gc%3df', 'GC=F'], ['%5EGSPC', '^GSPC'], ['EURUSD%3DX', 'EURUSD=X'],
    ['M%26M.NS', 'M&M.NS'], ['%255EGSPC', '^GSPC']])(
    '/stock/%s is headed %s, priced, and saved under that name', async (inAddress, expected) => {
      __SYNTHETIC__quotes = [{ ticker: expected, price: 100, change: 1, changePct: 1.01, marketCap: 'N/A' }]
      await openStock(inAddress)
      expect(heading()).toBe(expected)
      expect(fetched).toContain(`/api/prices?tickers=${encodeURIComponent(expected)}`)
      expect(SilentEventSource.urls).toEqual([`/api/stream/${encodeURIComponent(expected)}`])
      await waitFor(() => expect(document.body.textContent).toContain('(+1.01%)'))
      await waitFor(() => expect(star()).toBeEnabled())
      fireEvent.click(star())
      expect(saved()).toEqual([expected])
    })

  it('an address that is not valid encoding still opens, under the text as typed', async () => {
    await openStock('%zz')
    expect(heading()).toBe('%ZZ')
  })
})

describe('the watchlist holds one entry per security', () => {
  it('a list saved with both spellings loads as one entry', async () => {
    store.set(KEY, JSON.stringify(['BRK-B', 'AAPL', 'BRK.B']))
    const { result } = renderHook(() => useWatchlist())
    await waitFor(() => expect(result.current.items).toEqual(['BRK.B', 'AAPL']))
  })

  it('and is saved as one entry at the next change', async () => {
    store.set(KEY, JSON.stringify(['BRK-B', 'AAPL', 'BRK.B']))
    render(<><WatchlistButton ticker="BRK-B" /><WatchlistButton ticker="MSFT" /></>)
    await waitFor(() => expect(screen.getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(screen.getByRole('button', { name: 'Add MSFT to watchlist' }))
    expect(saved()).toEqual(['BRK.B', 'AAPL', 'MSFT'])
  })

  it('an entry the old page saved as GC%3DF is GC=F again, and can be removed there', async () => {
    store.set(KEY, JSON.stringify(['AAPL', 'GC%3DF']))
    await openStock('GC%3DF')
    await waitFor(() => expect(star()).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(star())
    expect(saved()).toEqual(['AAPL'])
  })

  it.each([['GSPC', '^GSPC'], ['^GSPC', 'GSPC'], ['tnx', '%5ETNX']])('/stock/%s shows an index saved as %s, and removes it', async (ticker, savedAs) => {
    store.set(KEY, JSON.stringify(['AAPL', savedAs]))
    await openStock(ticker)
    await waitFor(() => expect(star()).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(star())
    expect(saved()).toEqual(['AAPL'])
  })

  it('other entries are stored as before, a malformed one included', async () => {
    store.set(KEY, JSON.stringify(['vix', '^VIX', ' mkc-v ', 'btc-usd', 'GC=F', ' vod.l ', 'not a ticker']))
    render(<WatchlistButton ticker="AAPL" />)
    await waitFor(() => expect(star()).toBeEnabled())
    fireEvent.click(star())
    expect(saved()).toEqual(['^VIX', 'MKC-V', 'BTC-USD', 'GC=F', 'VOD.L', 'NOT A TICKER', 'AAPL'])
  })
})

describe('the breadcrumb names the security as the heading does', () => {
  it.each([['/stock/brk.b', 'BRK.B'], ['/stock/BRK-B', 'BRK.B']])('%s -> %s', (pathname, crumb) => {
    path.current = pathname
    render(<Breadcrumbs />)
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toBe(`Home/Markets/${crumb}`)
  })
})

it.each([['/stock/GC%3DF', 'GC=F'], ['/stock/%zz', '%ZZ']])('the breadcrumb decodes the address: %s -> %s', (pathname, crumb) => {
  path.current = pathname
  render(<Breadcrumbs />)
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toBe(`Home/Markets/${crumb}`)
})

describe('the search box names the security as its page does', () => {
  const RECENT = 'quantan_recent_searches'
  const row = (symbol: string) => ({ symbol, shortname: 'Example', exchange: 'NYQ', typeDisp: 'Equity' })
  const listed = () => screen.getAllByText(/^(BRK|MKC|VOD)/).map((e) => e.textContent)

  it('recent searches saved under both spellings show once', () => {
    store.set(RECENT, JSON.stringify([row('BRK-B'), row('BRK.B'), row('MKC-V'), row('VOD.L')]))
    render(<GlobalSearch />)
    fireEvent.focus(screen.getByLabelText('Search stocks and ETFs'))
    expect(listed()).toEqual(['BRK.B', 'MKC-V', 'VOD.L'])
    fireEvent.click(screen.getByLabelText('Remove BRK.B from recent searches'))
    expect(listed()).toEqual(['MKC-V', 'VOD.L'])
  })

  // AT&T is a name, not a symbol: Enter marks the first result and the next one opens it, not /stock/AT&T.
  // For a symbol the route answers with its own quote as well; Enter takes that one.
  it.each([['AT&T', ['T'], 'T', 2], ['M&M.NS', ['T', 'M&M.NS'], 'M%26M.NS', 1], ['nvda', ['T', 'NVDA'], 'NVDA', 1]])('%s and Enter', async (typed, listed, opened, presses) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ quotes: listed.map(row) }))))
    render(<GlobalSearch />)
    const box = screen.getByLabelText('Search stocks and ETFs')
    fireEvent.change(box, { target: { value: typed } })
    await screen.findAllByText('Example', {}, { timeout: 3000 })
    push.mockClear()
    for (let i = 1; i <= presses; i++) {
      expect(push).not.toHaveBeenCalled()
      fireEvent.keyDown(box, { key: 'Enter' })
      if (i < presses) await new Promise((r) => setTimeout(r, 550))
    }
    expect(push).toHaveBeenLastCalledWith(`/stock/${opened}`)
  })

  it('a result Yahoo calls BRK-B is listed and saved as BRK.B', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ quotes: [row('BRK-B')] }))))
    render(<GlobalSearch />)
    fireEvent.change(screen.getByLabelText('Search stocks and ETFs'), { target: { value: 'berkshire' } })
    fireEvent.click(await screen.findByText('BRK.B', {}, { timeout: 3000 }))
    expect(JSON.parse(store.get(RECENT)!).map((r: { symbol: string }) => r.symbol)).toEqual(['BRK.B'])
  })
})

function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}`
}

it('on a phone the ticker stands in the heading only: with the box beside it a long one made the page too wide', async () => {
  await openStock('RELIANCE.NS')
  const [box, ...others] = screen.getAllByText('RELIANCE.NS').filter((e) => e.className.includes('rounded-xl'))
  expect(box).toHaveClass('hidden', 'sm:flex', 'shrink-0')
  expect(others).toEqual([])
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('RELIANCE.NS')
})
