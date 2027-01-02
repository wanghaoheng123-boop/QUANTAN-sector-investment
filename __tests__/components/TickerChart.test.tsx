// @vitest-environment jsdom
/**
 * Q-256 — a refresh that fails must not take the chart away, and bars must never
 * stand under the name of another timeframe. Real stock and sector pages; only the
 * canvas and the network are replaced. Every price is invented.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChartBars } from '@/components/TickerChart'
import { markSynthetic } from '@/lib/synthetic'

const { drawn, toast } = vi.hoisted(() => ({ drawn: { range: '' } as { range: string; before?: unknown[] }, toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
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
  return { useKLineChart: ({ range, before }: { range: string; before?: unknown[] }) => ((drawn.range = range), (drawn.before = before), {
    chartReadyGen: 0, initError: false, crosshairData: null, emaLineRefs: { current: {} },
    vwapRef: ref, bbUpperRef: ref, bbMidRef: ref, bbLowerRef: ref, volSmaRef: ref,
  }) }
})

const POLL_5M = 30_000
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const barsOf = (close: number, over: object = {}) => ({
  candles: [1, 2].map((n) => ({ time: 1_798_000_000 + n * 300, open: 500, high: 900, low: 400, close, volume: 7 })),
  currency: 'USD', interval: '5m', missingDay: null, _cached: false, ...over,
})
const bars = (close: number, over: object = {}) => json(barsOf(close, over))

/** What /api/chart answers; `asked` holds the timeframe of every request, `sent` how it was sent. */
let answer: (range: string) => Response | Promise<Response>
let asked: string[]
let sent: (RequestInit & { url: string })[]
let quotesFail: boolean

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  asked = []
  sent = []
  quotesFail = false
  const kept = new Map<string, string>()
  const storage = {
    get length() { return kept.size }, clear: () => kept.clear(), getItem: (k: string) => kept.get(k) ?? null, key: () => null,
    removeItem: (k: string) => { kept.delete(k) }, setItem: (k: string, v: string) => { kept.set(k, String(v)) },
  } satisfies Storage
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!String(url).startsWith('/api/chart')) return Promise.resolve(json(String(url).startsWith('/api/prices') ? { quotes: [], unpriced: [] } : {}, quotesFail ? 500 : 200))
    const range = new URL(String(url), 'http://x').searchParams.get('range')!
    asked.push(range)
    sent.push({ ...init, url: String(url) })
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      Promise.resolve().then(() => answer(range)).then(resolve, reject)
    })
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const text = () => document.body.textContent ?? ''
const chart = () => screen.queryByRole('figure', { name: /Price chart for/ })
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const choose = (range: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name: range })) })
const shows = (price: string) => waitFor(() => expect(chart()?.getAttribute('aria-label')).toContain(price))
const failure = () => screen.queryByText(/^Refresh failed/)
const never = () => new Promise<Response>(() => {})
const retry = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry chart' })) })
const openTab = (name: string) => act(async () => { fireEvent.click(screen.getByRole('tab', { name })) })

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
    ['the answer has no bars', () => bars(0, { candles: [] }), '(no bars in this period)'],
    ['Yahoo has no bars', () => json({ error: 'No historical data found for ticker' }, 404), '(no bars in this period)'],
    ['the error has no text', () => Promise.reject(new Error('')), 'Chart fetch failed'],
    ['the answer is an error', () => json({ error: 'Yahoo is away' }), 'Yahoo is away'],
    ['the answer is not JSON', () => new Response('<html>'), 'JSON'],
    ['the bars are invented', () => bars(0, { candles: markSynthetic([{ close: 1 }]) }), '[I3]'],
    ['the older bars are invented', () => bars(707, { before: markSynthetic([{ close: 1 }]) }), '[I3]'],
  ])('a refresh fails because %s: the chart stays, with the reason and the time', async (_why, failing, reason) => {
    vi.setSystemTime(new Date(2026, 11, 22, 10, 14, 40)) // the refresh is in the next minute
    await mount()
    await shows('$505.00')
    const before = chart()
    const status = document.querySelector('p[role=status]')
    expect(status).toBeEmptyDOMElement()
    answer = failing
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toBeInTheDocument())
    expect(failure()).toHaveTextContent(reason)
    expect(failure()).toHaveTextContent('These 5m bars were loaded Dec 22, 10:14')
    expect(failure()).toBe(status) // there before its text, so a screen reader announces the text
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
    answer = never
    await wait(POLL_5M)
    expect(failure()).toBeNull()
    await wait(24_500)
    expect(failure()).toBeNull()
    await wait(1000)
    expect(failure()).toHaveTextContent('no answer in 25 s')
    await shows('$505.00')
  })

  it('Retry asks again at once and says so; more clicks ask nothing more, the next refresh replaces it', async () => {
    await mount()
    await shows('$505.00')
    answer = () => json({}, 500)
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toBeInTheDocument())
    await wait(POLL_5M / 2)
    let send = (_: Response) => {}
    answer = () => new Promise((resolve) => { send = resolve })
    const count = asked.length
    await retry()
    const button = screen.getByRole('button', { name: 'Retrying…' })
    const first = sent.at(-1)!.signal!
    await act(async () => { fireEvent.click(button) })
    expect(asked.length).toBe(count + 1)
    expect(first.aborted).toBe(false)
    await wait(POLL_5M / 2)
    expect(asked.length).toBe(count + 2)
    expect(first.aborted).toBe(true)
    expect(sent.at(-1)!.signal!.aborted).toBe(false)
    await act(async () => send(bars(606)))
    await shows('$606.00')
    expect(failure()).toBeNull()
  })

  it('a refresh never takes the copy the browser has kept, and the time counts the age of a copy on the way', async () => {
    vi.setSystemTime(new Date(2026, 11, 22, 10, 14, 40))
    await mount(() => { const r = bars(505); r.headers.set('age', '50'); return r })
    await shows('$505.00')
    expect(sent.map((r) => r.cache)).toEqual(sent.map(() => 'no-store'))
    answer = () => json({}, 500)
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toHaveTextContent('loaded Dec 22, 10:13'))
  })

  it.each([['abc', '10:14'], ['-3600', '10:14'], ['Infinity', '10:14']])('an age of %s is no age', async (age, time) => {
    vi.setSystemTime(new Date(2026, 11, 22, 10, 14, 10))
    await mount(() => { const r = bars(505); r.headers.set('age', age); return r })
    await shows('$505.00')
    answer = () => json({}, 500)
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toHaveTextContent(`loaded Dec 22, ${time}`))
  })

  it.each([
    ['our own 404', () => json({ error: 'No historical data found for ticker' }, 404)],
    ['a 404 without a text', () => new Response('', { status: 404 })],
    ['an empty answer', () => new Response('null')],
  ])('%s: no bars in the period, not a fault of the server', async (_what, first) => {
    await mount(first)
    await waitFor(() => expect(screen.getByText('Chart unavailable')).toBeInTheDocument())
    expect(screen.getByText('no bars in this period')).toBeInTheDocument()
  })

  it('a request that a newer one replaced says nothing and takes nothing away', async () => {
    await mount(never) // replaces the request for the first timeframe
    expect(text()).toContain('Loading chart data…')
    expect(text()).not.toContain('Chart unavailable')
    answer = () => bars(505)
    await wait(POLL_5M)
    await shows('$505.00')
    answer = never
    await choose('1m')
    await choose('3m')
    await wait(100)
    await shows('$505.00')
    expect(failure()).toBeNull()
    expect(text()).toContain('Loading 3m…')
  })

  it('leaving the Chart tab during a refresh is not a failure', async () => {
    await mount()
    await shows('$505.00')
    answer = never
    await wait(POLL_5M)
    await openTab('News')
    await openTab('Chart')
    await shows('$505.00')
    expect(failure()).toBeNull()
  })

  it.each([['3m', 30], ['15m', 60], ['1W', 60], ['1M', null], ['2Y', null]])('%s is asked for again after %s s', async (range, seconds) => {
    await mount()
    await choose(range)
    const count = asked.length
    await wait(((seconds ?? 200) - 1) * 1000)
    expect(asked.length).toBe(count)
    await wait(2000)
    expect(asked.slice(count)).toEqual(seconds ? [range] : [])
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

  it('the chart gets the dividend of the newest bar (Q-311)', async () => {
    await mount(() => bars(505, { paidOut: 2 }))
    await shows('$505.00')
    expect(text()).toContain('without the dividend of $2.00')
  })

  it('the chart gets the unit of the volume (Q-310)', async () => {
    await mount(() => bars(505, { volumeUnit: 'contracts' }))
    await shows('$505.00')
    expect(text()).toContain('Vol 7 contracts')
  })

  it('the chart gets the older bars, for its lines (Q-308)', async () => {
    await mount(() => bars(505, { before: [{ time: 1_797_999_000, open: 1, high: 1, low: 1, close: 1, volume: null }] }))
    await shows('$505.00')
    expect(drawn.before).toEqual([{ time: 1_797_999_000, open: 1, high: 1, low: 1, close: 1, volume: null }])
  })

  it('the bars of the timeframe before stay, under their own name, until the new ones come', async () => {
    await mount()
    await shows('$505.00')
    let send = (_: Response) => {}
    answer = () => new Promise((resolve) => { send = resolve })
    await choose('2Y')
    await shows('$505.00')
    expect(text()).toContain('5m on show · Loading 2Y…')
    expect(text()).toContain('5-MINUTE BARS')
    expect(drawn.range).toBe('5m')
    await act(async () => send(bars(707, { interval: '1wk' })))
    await shows('$707.00')
    expect(text()).not.toContain('Loading 2Y…')
    expect(text()).toContain('WEEKLY BARS')
    expect(drawn.range).toBe('2Y')
  })

  it('the notice stays, with the name of the bars, while another timeframe loads', async () => {
    await mount()
    await shows('$505.00')
    answer = () => json({}, 500)
    await wait(POLL_5M)
    await waitFor(() => expect(failure()).toBeInTheDocument())
    answer = never
    await choose('1m')
    expect(failure()).toHaveTextContent('Refresh failed (HTTP 500). These 5m bars were loaded')
    // 1m is asked for already: a button beside the notice about 5m would only ask for it once more.
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
  })

  it('a quote that failed is said above the chart', async () => {
    quotesFail = true
    await mount()
    await shows('$505.00')
    await waitFor(() => expect(screen.getByText('QUOTE DEGRADED')).toHaveAttribute('role', 'status'))
  })

  it.each([['answer', false], ['body', true]])('a late %s to Retry, after the timeframe has changed, is thrown away', async (_part, started) => {
    await mount(() => json({}, 500))
    await waitFor(() => expect(screen.getByText('Chart unavailable')).toBeInTheDocument())
    let late = () => {}
    answer = () => new Promise((resolve) => {
      if (!started) return (late = () => resolve(bars(505)))
      const slow = json({})
      slow.json = () => new Promise((body) => { late = () => body(barsOf(505)) })
      resolve(slow)
    })
    await retry()
    answer = () => bars(707)
    await choose('1m')
    await shows('$707.00')
    await act(async () => late())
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
    await openTab('News')
    const count = asked.length
    await wait(3 * POLL_5M)
    expect(asked.length).toBe(count)
    answer = () => json({}, 500)
    await openTab('Chart')
    await waitFor(() => expect(failure()).toBeInTheDocument())
    expect(asked.length).toBe(count + 1)
    await shows('$505.00')
  })
})

it('bars belong to one security: another one starts without them, and its name is encoded', async () => {
  answer = () => bars(505)
  const { result, rerender } = renderHook(({ ticker }) => useChartBars(ticker, '1Y', true), { initialProps: { ticker: 'AAPL' } })
  await waitFor(() => expect(result.current.bars?.ticker).toBe('AAPL'))
  answer = never
  rerender({ ticker: '^VIX' })
  expect(result.current.bars).toBeNull()
  expect(sent.at(-1)!.url).toBe('/api/chart/%5EVIX?range=1Y')
})
