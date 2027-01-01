// @vitest-environment jsdom
/**
 * Q-170 (UX-10) — internal jargon must not reach rendered user copy.
 * "Codex" and "SSOT" are repo-internal names; a user cannot act on them.
 */
import { act, cleanup, render } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameworksTab } from '@/components/stock/quantlab/tabs/FrameworksTab'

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

class InertEventSource {
  onmessage = null; onerror = null; onopen = null; readyState = 1
  constructor(public url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

function stubNetwork() {
  const m = new Map<string, string>()
  const storage = {
    get length() { return m.size }, clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null, key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k) }, setItem: (k: string, v: string) => { m.set(k, String(v)) },
  } as Storage
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', InertEventSource)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const JARGON = /Codex|SSOT/

describe('internal jargon in rendered copy (Q-170)', () => {
  it('stock page', async () => {
    stubNetwork()
    const { default: StockPage } = await import('@/app/stock/[ticker]/page')
    let container!: HTMLElement
    await act(async () => {
      container = render(<Suspense fallback={null}><StockPage params={Promise.resolve({ ticker: 'AAPL' })} /></Suspense>).container
    })
    expect(container.textContent ?? '').toContain('Quant Lab')
    expect(container.textContent ?? '').not.toMatch(JARGON)
  })

  it('Frameworks tab', () => {
    const { container } = render(<FrameworksTab />)
    expect(container.textContent ?? '').toContain('framework themes')
    expect(container.textContent ?? '').not.toMatch(JARGON)
  })

  it('backtest page header (data state)', async () => {
    stubNetwork()
    const payload = {
      results: [], instruments: [], computedAt: '2026-11-01T00:00:00.000Z',
      portfolio: {
        avgReturn: 0, avgAnnReturn: 0, bnhAvg: 0, alpha: 0, sharpeRatio: null, sortinoRatio: null,
        maxPortfolioDd: 0, winRate: 0, profitFactor: 0, avgTradeReturn: 0, totalTrades: 0,
        totalInstruments: 0, sectorSummary: {},
      },
    }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }))))
    const { default: BacktestPage } = await import('@/app/backtest/page')
    const { container, findByText } = render(<BacktestPage />)
    // Header only exists in the data state — wait for it so the check is not vacuous.
    await findByText('Institutional Backtest')
    expect(container.textContent ?? '').not.toMatch(JARGON)
  })
})

// Q-170 red-team R2: the stock-page render above never mounts the dynamic
// QuantLabPanel, so its tab labels were invisible to that check. Assert the
// labels themselves — the source of what the tab bar renders.
import { QUANT_LAB_TABS } from '@/components/stock/quantlab/constants'
describe('Q-170: Quant Lab tab labels carry no internal jargon', () => {
  it('no tab label says Codex or SSOT, and the frameworks tab has a plain name', () => {
    const labels = QUANT_LAB_TABS.map((t) => t.label)
    for (const l of labels) expect(l).not.toMatch(/Codex|SSOT/)
    expect(QUANT_LAB_TABS.find((t) => t.key === 'frameworks')?.label).toBe('Investing frameworks')
  })
})
