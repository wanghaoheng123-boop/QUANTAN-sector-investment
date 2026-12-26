// @vitest-environment jsdom
/**
 * Q-197 — the chart says which day its last price is from, what its % is measured
 * against, and when it is behind. Real pages and real legend; only the canvas is
 * replaced. Every price is invented.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import KLineChart from '@/components/KLineChart'

// East of UTC, where a bar's day would print as the next one if the reader's clock decided.
const { toast } = vi.hoisted(() => ({ zone: (process.env.TZ = 'Pacific/Auckland'), toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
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

const bar = (time: string | number, close: number, day?: string) => ({ time, day, open: 500, high: 510, low: 490, close, volume: 7 })
const CANDLES = [bar('2026-12-21', 500), bar('2026-12-22', 505)]
const chart = (candles: ReturnType<typeof bar>[], missingDay: string | null = null, interval: string | null = '1d') =>
  render(<KLineChart candles={candles} missingDay={missingDay} interval={interval} range="1M" currency="USD" color="#3b82f6" ticker="TEST" />)
const text = () => document.body.textContent ?? ''
const label = () => screen.getByRole('img', { name: /Price chart for/ }).getAttribute('aria-label')

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('KLineChart legend', () => {
  it('dates its last price and the price its % is measured from', () => {
    chart(CANDLES)
    expect(text()).toContain('+1.00%Dec 22 vs Dec 21')
    expect(text()).not.toMatch(/not in Yahoo/)
    expect(label()).toContain('Latest close $505.00 (Dec 22), range $490.00–$510.00.')
  })

  it('a gap before the last bar shows in the date it is measured from', () => {
    chart([bar('2026-12-18', 500), bar('2026-12-22', 505)])
    expect(text()).toContain('Dec 22 vs Dec 18')
  })

  it('says so when a session is missing', () => {
    chart(CANDLES, '2026-12-23')
    expect(screen.getByText('Dec 23 is not in Yahoo\'s daily history yet')).toBeInTheDocument()
    expect(label()).toContain('Dec 23 is not in Yahoo\'s daily history yet')
  })

  it('names yesterday when it is the hole between its last two bars', () => {
    chart([bar('2026-12-21', 500), bar('2026-12-23', 505)], '2026-12-22')
    expect(text()).toContain('Dec 23 vs Dec 21')
    expect(label()).toContain('Dec 22 is not in Yahoo\'s daily history yet.')
  })

  it('names no day to be measured from when the % is measured from the bar\'s own open', () => {
    chart([bar('2026-12-21', 0), bar('2026-12-22', 505)])
    expect(text()).toContain('+1.00%Dec 22')
    expect(text()).not.toContain(' vs ')
  })

  it('one bar has nothing to be measured from', () => {
    chart([bar('2026-12-22', 505)])
    expect(text()).toContain('Dec 22')
    expect(text()).not.toContain(' vs ')
  })

  it.each([
    ['1wk', [bar('2026-12-14', 500), bar('2026-12-21', 505)], 'week of Dec 21', 'week of Dec 14'],
    ['1mo', [bar('2026-11-01', 500), bar('2026-12-01', 505)], 'Dec 2026', 'Nov 2026'],
    ['1wk', [bar('2026-12-21', 500), bar('2026-12-28', 505, '2026-12-28')], 'Dec 28', 'week of Dec 21'],
    ['1mo', [bar('2026-12-01', 500), bar('2027-01-01', 505, '2027-01-04')], 'Jan 4', 'Dec 2026'],
  ])('names the periods it compares: %s', (interval, candles, latest, basis) => {
    chart(candles, null, interval)
    expect(text()).toContain(`+1.00%${latest} vs ${basis}`)
    expect(label()).toContain(`Latest close $505.00 (${latest}), range`)
  })

  const at = (iso: string) => Date.parse(iso) / 1000

  // Q-258: after a closure these bars are days old, and the axis shows their times without a zone.
  it.each(['1m', '3m (from 1m)', '5m', '15m', '1h'])('bars shorter than a day name their day and time: %s', (interval) => {
    chart([bar(at('2026-12-23T16:25Z'), 500), bar(at('2026-12-23T16:30Z'), 505)], null, interval)
    expect(text()).toContain('+1.00%Dec 23, 16:30 UTC vs 16:25 UTC')
    expect(label()).toContain('Latest close $505.00 (Dec 23, 16:30 UTC), range')
  })

  it('the first bar of a session is measured from a bar of another day', () => {
    chart([bar(at('2026-12-23T16:30Z'), 500), bar(at('2026-12-28T00:00Z'), 505)], null, '5m')
    expect(text()).toContain('+1.00%Dec 28, 00:00 UTC vs Dec 23, 16:30 UTC')
  })

  it('names one minute once when both of the last bars are of it', () => {
    chart([bar(at('2026-12-23T21:59Z'), 500), bar(at('2026-12-23T21:59:51Z'), 505)], null, '1m')
    expect(text()).toContain('+1.00%Dec 23, 21:59 UTC')
    expect(text()).not.toContain(' vs ')
  })

  it('a chart that is given no interval names no time', () => {
    chart([bar(at('2026-12-23T16:25Z'), 500), bar(at('2026-12-23T16:30Z'), 505)], null, null)
    expect(text()).not.toMatch(/Dec \d|UTC/)
    expect(label()).toContain('Latest close $505.00, range')
  })
})

describe('the pages hand the chart the day of its own answer', () => {
  function stub(missingDay: string | null, interval: string) {
    const m = new Map<string, string>()
    const storage = {
      get length() { return m.size }, clear: () => m.clear(), getItem: (k: string) => m.get(k) ?? null, key: () => null,
      removeItem: (k: string) => { m.delete(k) }, setItem: (k: string, v: string) => { m.set(k, String(v)) },
    } satisfies Storage
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).startsWith('/api/chart') ? { candles: CANDLES, currency: 'USD', missingDay, interval } : String(url).startsWith('/api/prices') ? { quotes: [], unpriced: [] } : {},
    ), { headers: { 'content-type': 'application/json' } })))
  }

  it.each([
    ['/stock/[ticker]', async () => { const { default: P } = await import('@/app/stock/[ticker]/page'); return <P params={Promise.resolve({ ticker: 'AAPL' })} /> }],
    ['/sector/[slug]', async () => { const { default: P } = await import('@/app/sector/[slug]/page'); return <P params={Promise.resolve({ slug: 'technology' })} /> }],
  ])('%s, also after another range is chosen', async (_name, page) => {
    stub('2026-12-23', '1d')
    const el = await page()
    await act(async () => { render(<Suspense fallback={null}>{el}</Suspense>) })
    await waitFor(() => expect(screen.getByText('Dec 23 is not in Yahoo\'s daily history yet')).toBeInTheDocument())
    stub(null, '1wk')
    fireEvent.click(screen.getByRole('button', { name: '2Y' }))
    await waitFor(() => expect(text()).not.toMatch(/not in Yahoo/))
    await waitFor(() => expect(text()).toContain('+1.00%week of Dec 22 vs week of Dec 21'))
  })

  it('/stock/[ticker]: a button sets the lines, and looks pressed only while they are its own (Q-252)', async () => {
    stub(null, '1d')
    const { default: P } = await import('@/app/stock/[ticker]/page')
    await act(async () => { render(<Suspense fallback={null}><P params={Promise.resolve({ ticker: 'AAPL' })} /></Suspense>) })
    const button = () => screen.getByRole('button', { name: 'BB' })
    const lines = () => screen.getByTestId('kline-legend').textContent!.match(/EMA \d+|VWAP|BB|Fib|Vol SMA/g)
    fireEvent.click(await screen.findByRole('button', { name: 'BB' }))
    await waitFor(() => expect(lines()).toEqual(['BB', 'Vol SMA']))
    expect(button()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Show EMA20' }))
    await waitFor(() => expect(lines()).toEqual(['EMA 20', 'BB', 'Vol SMA']))
    expect(button()).toHaveAttribute('aria-pressed', 'false')
  })
})
