// @vitest-environment jsdom
/**
 * Q-256 — a refresh that fails must not take the chart away, and bars must never
 * stand under the name of another timeframe. Real stock and sector pages; only the
 * canvas and the network are replaced. Every price is invented.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markSynthetic } from '@/lib/synthetic'

const { toast } = vi.hoisted(() => ({ toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
vi.mock('@/hooks/useErrorToast', () => ({ useErrorToast: () => toast }))
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }), signIn: () => {}, signOut: () => {},
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('notFound') },
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/hooks/useKLineChart', () => {
  const ref = { current: null }
  return { useKLineChart: () => ({
    chartReadyGen: 0, initError: false, crosshairData: null, emaLineRefs: { current: {} },
    vwapRef: ref, bbUpperRef: ref, bbMidRef: ref, bbLowerRef: ref, volSmaRef: ref,
  }) }
})

const POLL_5M = 30_000
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const bars = (close: number, over: object = {}) => json({
  candles: [1, 2].map((n) => ({ time: 1_798_000_000 + n * 300, open: 500, high: 900, low: 400, close, volume: 7 })),
  currency: 'USD', interval: '5m', missingDay: null, _cached: false, ...over,
})

/** What /api/chart answers; `asked` holds the timeframe of every request. */
let answer: (range: string) => Response | Promise<Response>
let asked: string[]

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  asked = []
  const kept = new Map<string, string>()
  const storage = {
    get length() { return kept.size }, clear: () => kept.clear(), getItem: (k: string) => kept.get(k) ?? null, key: () => null,
    removeItem: (k: string) => { kept.delete(k) }, setItem: (k: string, v: string) => { kept.set(k, String(v)) },
  } satisfies Storage
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('/api/chart')) return Promise.resolve(json(String(url).startsWith('/api/prices') ? { quotes: [], unpriced: [] } : {}))
    const range = new URL(String(url), 'http://x').searchParams.get('range')!
    asked.push(range)
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      Promise.resolve().then(() => answer(range)).then(resolve, reject)
    })
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const text = () => document.body.textContent ?? ''
const chart = () => screen.queryByRole('img', { name: /Price chart for/ })
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const choose = (range: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name: range })) })
const shows = (price: string) => waitFor(() => expect(chart()?.getAttribute('aria-label')).toContain(price))
const failure = () => screen.queryByText(/^Refresh failed/)

const PAGES: [string, () => Promise<React.ReactElement>][] = [
  ['/stock/[ticker]', async () => { const { default: P } = await import('@/app/stock/[ticker]/page'); return <P params={Promise.resolve({ ticker: 'AAPL' })} /> }],
  ['/sector/[slug]', async () => { const { default: P } = await import('@/app/sector/[slug]/page'); return <P params={Promise.resolve({ slug: 'technology' })} /> }],
]

describe.each(PAGES)('%s', (_name, page) => {
  /** The page with the 5-minute chart, which asks again every 30 seconds. */
  async function mount(first: typeof answer = () => bars(505)) {
    answer = first
    const el = await page()
    await act(async () => { render(<Suspense fallback={null}>{el}</Suspense>) })
    await choose('5m')
    await waitFor(() => expect(asked.at(-1)).toBe('5m'))
  }

  it.each<[string, typeof answer, string]>([
    ['the server fails', () => json({ error: 'x' }, 500), 'HTTP 500'],
    ['there is no connection', () => Promise.reject(new TypeError('Failed to fetch')), 'Failed to fetch'],
    ['the answer has no bars', () => bars(0, { candles: [] }), 'No historical data returned for this range'],
    ['the answer is an error', () => json({ error: 'Yahoo is away' }), 'Yahoo is away'],
    ['the answer is not JSON', () => new Response('<html>'), 'JSON'],
    ['the bars are invented', () => bars(0, { candles: markSynthetic([{ close: 1 }]) }), '[I3]'],
  ])('a refresh fails because %s: the chart stays, with the reason and the time', async (_why, failing, reason) => {
    vi.setSystemTime(new Date(2026, 11, 22, 10, 14))
    await mount()
    await shows('$505.00')
    const before = chart()
    answer = failing
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toBeInTheDocument())
    expect(failure()).toHaveTextContent(reason)
    expect(failure()).toHaveTextContent('These bars were loaded Dec 22, 10:14')
    expect(failure()).toHaveAttribute('role', 'status')
    // The same element: a new one would have lost the reader's zoom.
    expect(chart()).toBe(before)

    // While the next refresh runs the notice stays. Its answer takes it away.
    let send = (_: Response) => {}
    answer = () => new Promise((resolve) => { send = resolve })
    const count = asked.length
    await wait(POLL_5M)
    expect(asked.length).toBe(count + 1)
    expect(failure()).toBeInTheDocument()
    await act(async () => send(bars(606)))
    await shows('$606.00')
    expect(failure()).toBeNull()
    expect(chart()).toBe(before)
  })

  it('a server that never answers is a failed refresh too', async () => {
    await mount()
    await shows('$505.00')
    answer = () => new Promise(() => {})
    await wait(POLL_5M)
    expect(failure()).toBeNull()
    await wait(POLL_5M - 1000)
    expect(failure()).toHaveTextContent('no answer in 25 s')
    await shows('$505.00')
  })

  it('Retry asks again at once', async () => {
    await mount()
    await shows('$505.00')
    answer = () => json({}, 500)
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toBeInTheDocument())
    answer = () => bars(606)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry chart' })) })
    await shows('$606.00')
    expect(failure()).toBeNull()
  })

  it('another timeframe that fails does not get the bars of the one before', async () => {
    await mount()
    await shows('$505.00')
    answer = () => json({}, 500)
    await choose('1m')
    await waitFor(() => expect(screen.getByText('Chart unavailable')).toBeInTheDocument())
    expect(chart()).toBeNull()
    expect(text()).toContain('HTTP 500')
    // The way back shows no old bars either until they are asked for again.
    answer = () => bars(707)
    await choose('5m')
    await shows('$707.00')
  })

  it('the bars of the timeframe before stay, under their own name, until the new ones come', async () => {
    await mount()
    await shows('$505.00')
    let send = (_: Response) => {}
    answer = () => new Promise((resolve) => { send = resolve })
    await choose('2Y')
    await shows('$505.00')
    expect(text()).toContain('Loading 2Y…')
    expect(text()).toContain('INTRADAY BARS')
    await act(async () => send(bars(707, { interval: '1wk' })))
    await shows('$707.00')
    expect(text()).not.toContain('Loading 2Y…')
    expect(text()).toContain('DAILY+ BARS')
  })

  it('an answer to Retry that comes after the timeframe has changed is thrown away', async () => {
    await mount(() => json({}, 500))
    await waitFor(() => expect(screen.getByText('Chart unavailable')).toBeInTheDocument())
    let late = (_: Response) => {}
    answer = () => new Promise((resolve) => { late = resolve })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry chart' })) })
    answer = () => bars(707)
    await choose('1m')
    await shows('$707.00')
    await act(async () => late(bars(505)))
    await wait(100)
    await shows('$707.00')
  })

  it('a stored copy is named as one', async () => {
    await mount(() => bars(505, { _cached: true }))
    await shows('$505.00')
    expect(text()).toContain('chart: Cached')
    answer = () => bars(606)
    await wait(POLL_5M)
    await shows('$606.00')
    expect(text()).not.toContain('chart: Cached')
  })

  it('no chart is asked for while another tab is open; the way back keeps the bars if the refresh fails', async () => {
    await mount()
    await shows('$505.00')
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'News' })) })
    const count = asked.length
    await wait(3 * POLL_5M)
    expect(asked.length).toBe(count)
    answer = () => json({}, 500)
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'Chart' })) })
    await waitFor(() => expect(failure()).toBeInTheDocument())
    expect(asked.length).toBe(count + 1)
    await shows('$505.00')
  })
})
