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

const bar = (time: string, close: number) => ({ time, open: 500, high: 510, low: 490, close, volume: 7 })
const CANDLES = [bar('2026-12-21', 500), bar('2026-12-22', 505)]
const chart = (candles: typeof CANDLES, lastTradeDay: string | null, missingDay: string | null = null) =>
  render(<KLineChart candles={candles} lastTradeDay={lastTradeDay} missingDay={missingDay} currency="USD" color="#3b82f6" ticker="TEST" />)
const text = () => document.body.textContent ?? ''
const label = () => screen.getByRole('img', { name: /Price chart for/ }).getAttribute('aria-label')

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('KLineChart legend', () => {
  it('dates its last price and the price its % is measured from', () => {
    chart(CANDLES, '2026-12-22')
    expect(text()).toContain('+1.00%Dec 22 vs Dec 21')
    expect(text()).not.toMatch(/not in Yahoo/)
    expect(label()).toContain('Latest close 505.00 on Dec 22,')
  })

  it('a gap before the last bar shows in the date it is measured from', () => {
    chart([bar('2026-12-18', 500), bar('2026-12-22', 505)], '2026-12-22')
    expect(text()).toContain('Dec 22 vs Dec 18')
  })

  it('says so when a session is missing', () => {
    chart(CANDLES, '2026-12-23', '2026-12-23')
    expect(screen.getByText('Dec 23 is not in Yahoo\'s daily history yet')).toBeInTheDocument()
    expect(label()).toContain('Dec 23 is not in Yahoo\'s daily history yet')
  })

  it('names yesterday when it is the hole between its last two bars', () => {
    chart([bar('2026-12-21', 500), bar('2026-12-23', 505)], '2026-12-23', '2026-12-22')
    expect(text()).toContain('Dec 23 vs Dec 21')
    expect(label()).toContain('Dec 22 is not in Yahoo\'s daily history yet.')
  })

  it('names no day to be measured from when the % is measured from the bar\'s own open', () => {
    chart([bar('2026-12-21', 0), bar('2026-12-22', 505)], '2026-12-22')
    expect(text()).toContain('+1.00%Dec 22')
    expect(text()).not.toContain(' vs ')
  })

  it('one bar has nothing to be measured from', () => {
    chart([bar('2026-12-22', 505)], '2026-12-22')
    expect(text()).toContain('Dec 22')
    expect(text()).not.toContain(' vs ')
  })

  it('prints no day when the bars are not days', () => {
    chart(CANDLES, null)
    expect(text()).not.toMatch(/Dec \d|not in Yahoo/)
    expect(label()).toContain('Latest close 505.00, range')
  })
})

describe('the pages hand the chart the day of its own answer', () => {
  function stub(lastTradeDay: string | null, missingDay: string | null) {
    const m = new Map<string, string>()
    const storage = {
      get length() { return m.size }, clear: () => m.clear(), getItem: (k: string) => m.get(k) ?? null, key: () => null,
      removeItem: (k: string) => { m.delete(k) }, setItem: (k: string, v: string) => { m.set(k, String(v)) },
    } satisfies Storage
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).startsWith('/api/chart') ? { candles: CANDLES, currency: 'USD', lastTradeDay, missingDay } : String(url).startsWith('/api/prices') ? { quotes: [], unpriced: [] } : {},
    ), { headers: { 'content-type': 'application/json' } })))
  }

  it.each([
    ['/stock/[ticker]', async () => { const { default: P } = await import('@/app/stock/[ticker]/page'); return <P params={Promise.resolve({ ticker: 'AAPL' })} /> }],
    ['/sector/[slug]', async () => { const { default: P } = await import('@/app/sector/[slug]/page'); return <P params={Promise.resolve({ slug: 'technology' })} /> }],
  ])('%s, also after another range is chosen', async (_name, page) => {
    stub('2026-12-23', '2026-12-23')
    const el = await page()
    await act(async () => { render(<Suspense fallback={null}>{el}</Suspense>) })
    await waitFor(() => expect(screen.getByText('Dec 23 is not in Yahoo\'s daily history yet')).toBeInTheDocument())
    stub(null, null)
    fireEvent.click(screen.getByRole('button', { name: '2Y' }))
    await waitFor(() => expect(text()).not.toMatch(/not in Yahoo/))
    await waitFor(() => expect(text()).toContain('+1.00%'))
    expect(text()).not.toContain('Dec 22 vs')
  })
})
