// @vitest-environment jsdom
/**
 * Q-195 — a price must carry its own unit: a London price in pence was printed
 * with a dollar sign. Drives the real pages; only the chart is replaced, to
 * read the currency each caller hands it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BtcChartPanel from '@/components/crypto/BtcChartPanel'
import { allEmaOff } from '@/lib/chartEma'

const { toast } = vi.hoisted(() => ({ toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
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
vi.mock('@/components/KLineChart', () => ({
  default: ({ currency, volumeUnit }: { currency: string | null; volumeUnit?: string | null }) => (
    <div data-testid="chart-currency" data-volume-unit={volumeUnit}>{JSON.stringify(currency) ?? 'not passed'}</div>
  ),
}))

type Listener = (evt: { data: string }) => void
class ControlledEventSource {
  static all: ControlledEventSource[] = []
  onmessage = null; onerror = null; onopen = null; readyState = 1
  private listeners = new Map<string, Listener[]>()
  constructor(public url: string) { ControlledEventSource.all.push(this) }
  addEventListener(type: string, fn: Listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]) }
  removeEventListener() {}
  close() {}
  emit(type: string, data: unknown) { for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) }) }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const CANDLES = [{ time: '2026-10-16', open: 1, high: 2, low: 1, close: 2, volume: 10 }]

/** `prices: null` leaves the REST boot unanswered, so only the stream can price the page. */
function stubNetwork(prices: unknown, chartCurrency?: string | null) {
  const m = new Map<string, string>()
  const storage = {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k) },
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
  } satisfies Storage
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', ControlledEventSource)
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (String(url).startsWith('/api/prices')) return prices === null ? new Promise<Response>(() => {}) : Promise.resolve(json(prices))
    return Promise.resolve(json(String(url).startsWith('/api/chart') ? { candles: CANDLES, currency: chartCurrency } : {}))
  }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); ControlledEventSource.all = [] })

async function mountStock(ticker: string) {
  const { default: StockPage } = await import('@/app/stock/[ticker]/page')
  await act(async () => {
    render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker })} /></Suspense>)
  })
}

const boot = (ticker: string, currency: string | null) => ({
  quotes: [{ ticker, price: 512.25, change: 1, changePct: 0.8, marketCap: '44B GBP', currency }], unpriced: [],
})

describe('/stock/[ticker] — the header and the chart each print the unit of their own answer', () => {
  it.each([
    ['VOD.L', 'GBp', '512.25 GBp', '"GBp"'],
    ['^VIX', null, '512.25', 'null'],
    ['AAPL', 'USD', '$512.25', '"USD"'],
  ])('%s (%s)', async (ticker, currency, header, chart) => {
    stubNetwork(boot(ticker, currency), currency)
    await mountStock(ticker)
    await waitFor(() => expect(screen.getByText(header)).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe(chart))
  })

  // One hundredth is a large step for a currency pair; for a share it is the smallest one.
  it.each([
    ['AAABBB=X', 1.23456, 0.01234, '$1.2346', '+0.0123'], ['TEST', 0.45678, 0.01234, '$0.4568', '+0.0123'],
    ['TEST', 1.23456, 0.01234, '$1.23', '+0.01'], ['TEST', 512.25, 0.0021, '$512.25', '+0.0021'],
  ])('%s at %s: the change has the decimals of the price (Q-245)', async (ticker, price, change, header, line) => {
    stubNetwork({ quotes: [{ ticker, price, change, changePct: 0.8, marketCap: 'N/A', currency: 'USD' }], unpriced: [] }, 'USD')
    await mountStock(ticker)
    await waitFor(() => expect(screen.getByText(header)).toBeInTheDocument())
    expect(document.body.textContent).toContain(` ${line} (+0.80%)`)
  })

  it('the chart keeps its unit when no quote ever arrives', async () => {
    stubNetwork(null, 'USD')
    await mountStock('AAPL')
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('"USD"'))
  })

  it('a chart answer that names no unit gets none, not the quote\'s', async () => {
    stubNetwork(boot('AAPL', 'USD'))
    await mountStock('AAPL')
    await waitFor(() => expect(screen.getByText('$512.25')).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('null'))
  })

  it('another range replaces the unit together with the candles', async () => {
    stubNetwork(boot('VOD.L', 'GBp'), 'GBp')
    await mountStock('VOD.L')
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('"GBp"'))
    stubNetwork(boot('VOD.L', 'GBp'))
    fireEvent.click(screen.getByRole('button', { name: '6M' }))
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('null'))
  })

  it('a tick that beats the REST boot prints its unit, never a bare or dollar number', async () => {
    stubNetwork(null)
    await mountStock('VOD.L')
    await waitFor(() => expect(ControlledEventSource.all.length).toBeGreaterThan(0))
    act(() => {
      ControlledEventSource.all[0].emit('quote', {
        ticker: 'VOD.L', price: 513.5, change: 1, changePct: 0.8, marketOpen: true, currency: 'GBp',
        timestamp: '2026-10-19T15:00:00.000Z', quoteTime: '2026-10-19T14:59:58.000Z',
      })
    })
    await waitFor(() => expect(screen.getByText('513.50 GBp')).toBeInTheDocument())
  })
})

describe('US-only chart callers state USD', () => {
  it('/sector/[slug]', async () => {
    stubNetwork(boot('XLK', 'USD'))
    const { default: SectorPage } = await import('@/app/sector/[slug]/page')
    await act(async () => {
      render(<Suspense fallback={null}><SectorPage params={Promise.resolve({ slug: 'technology' })} /></Suspense>)
    })
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('"USD"'))
  })

  it('the BTC chart panel, whose exchanges count the volume in coins', async () => {
    const vis = { ...allEmaOff(), vwap: false, bollingerBands: false, fibonacci: false, volSma: true }
    render(
      <BtcChartPanel
        candles={CANDLES} loading={false} fetchError={null} restFallbackNote={null} wsConnected={false}
        activeRange="1d" activeIndicator="ema" onIndicatorPresetChange={() => {}}
        vis={vis} onVisToggle={() => {}}
      />,
    )
    await waitFor(() => expect(screen.getByTestId('chart-currency').textContent).toBe('"USD"'))
    expect(screen.getByTestId('chart-currency').dataset.volumeUnit).toBe('BTC')
  })
})
