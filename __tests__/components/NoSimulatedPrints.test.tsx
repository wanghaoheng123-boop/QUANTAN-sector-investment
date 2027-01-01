// @vitest-environment jsdom
/**
 * Q-089 — no invented dark-pool trades. The stock and sector pages, with the
 * short-interest tab open, show only what /api/darkpool answered.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

class QuietEventSource {
  onmessage = null; onerror = null; onopen = null; readyState = 1
  constructor(public url: string) {}
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size }, clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null, key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k) }, setItem: (k: string, v: string) => { m.set(k, String(v)) },
  }
}

// Invented figures (I8).
const ANALYSIS = {
  ticker: 'ABCD', fetchedAt: '2026-08-15T00:39:59.000Z', statusNote: null,
  quote: { price: 250, currency: 'USD', change: 1.2, changePct: 0.48, quoteTime: '2026-08-14T20:00:00.000Z', marketOpen: false, calendar: 'us-equity', timeZone: 'America/New_York' },
  metrics: {
    sharesShorted: 123_456_789, shortFloatPct: 1.25, shortInterestAsOf: '2026-07-31', shortInterestAgeDays: 15,
    shortInterestStale: false, daysToCover: 2.5, avgDailyVolume: 34_567_890, sharesOutstanding: 9_876_543_210,
    sharesFloat: 8_765_432_100, floatWithheld: null,
  },
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe.each([
  ['/stock/AAPL', async () => {
    const { default: Page } = await import('@/app/stock/[ticker]/page')
    return <Page params={Promise.resolve({ ticker: 'AAPL' })} />
  }],
  ['/sector/technology', async () => {
    const { default: Page } = await import('@/app/sector/[slug]/page')
    return <Page params={Promise.resolve({ slug: 'technology' })} />
  }],
] as const)('%s', (name, page) => {
  it('shows no invented prints, on any part of the page or its short-interest panel', async () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    vi.stubGlobal('EventSource', QuietEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(json(String(url).startsWith('/api/darkpool/') ? ANALYSIS : {}))))
    const element = await page()
    await act(async () => { render(<Suspense fallback={null}>{element}</Suspense>) })
    const banned = /block prints|off-exchange flow|illustrative|simulated/i

    // The first tab, before the panel is opened.
    expect(document.body.innerHTML).not.toMatch(banned)

    fireEvent.click(await screen.findByRole('tab', { name: 'Short Interest' }))
    await waitFor(() => expect(document.body.textContent).toContain('Off-exchange (dark-pool) volume is not published by this data source.'), { timeout: 5000 })
    expect(document.body.textContent).toContain('123.46M shares')
    // The sector page's guide is collapsed until opened.
    if (name.startsWith('/sector/')) {
      const guide = document.querySelector('section[aria-labelledby^="guide-sector-"] button[aria-expanded="false"]')
      expect(guide).not.toBeNull()
      act(() => { fireEvent.click(guide!) })
      expect(document.body.textContent).toContain('off-exchange (dark-pool) volume and trades')
    }

    expect(document.body.innerHTML).not.toMatch(banned)
  })
})
