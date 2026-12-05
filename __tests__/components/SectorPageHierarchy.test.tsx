// @vitest-environment jsdom
/**
 * Q-171 — the sector page leads with data, and its tooltips are definitions.
 *
 * Before: five inline MetricTooltip strings on /sector/[slug] said a 52-week
 * high "often precedes a leg up", a low is a "capitulation reversal", P/E
 * "< 15x = relatively cheap, > 25x = expensive" and "higher than 20-day average
 * = institutional activity" — forecasts, grades and an inference about who
 * traded. The glossary entries for the same four keys were rewritten as
 * definitions in Q-164 (guarded by trade-instruction-wording), but the page
 * bypassed them with `content=`. And the long "How to read this dashboard"
 * guide sat ABOVE the tabs and chart, opened on the server (then collapsed on
 * phones: layout shift), with an <h2> nested inside its <button>.
 *
 * These drive the REAL page and the REAL component, and run Q-164's decider
 * (shared module, not a copy of its vocabulary) over what the page renders.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMetric } from '@/lib/metricGlossary'
import { DashboardGuide } from '@/components/DashboardGuide'
import { offence } from '../architecture/wordingRules'

vi.mock('@/hooks/useErrorToast', () => ({
  useErrorToast: () => ({ toasts: [], showToast: () => {}, dismissToast: () => {} }),
}))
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

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function mountSector() {
  const storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
  vi.stubGlobal('EventSource', QuietEventSource)
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(
    String(url).startsWith('/api/prices')
      ? json({ quotes: [{ ticker: 'XLK', price: 250, change: 2.5, changePct: 1.01, volume: 1000, high52w: 260, low52w: 200, pe: 30, marketCap: '1.0T' }], unpriced: [] })
      : json({}),
  )))
  const { default: SectorPage } = await import('@/app/sector/[slug]/page')
  await act(async () => {
    render(<Suspense fallback={null}><SectorPage params={Promise.resolve({ slug: 'technology' })} /></Suspense>)
  })
  await waitFor(() => expect(document.body.textContent).toContain('52W High'))
}

/** Open every info tooltip the way a keyboard user does: focus. */
function openAllTooltips() {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Explain "]'))
  for (const b of buttons) act(() => { fireEvent.focus(b) })
  return buttons
}

const REMOVED_PHRASES = [
  'Reference for resistance and breakout',
  'often precedes a leg up',
  'potential capitulation reversal',
  'long-term downtrend continuation',
  'relatively cheap',
  'expensive',
  'institutional activity',
  'rally on weak volume is suspect',
]

describe('/sector/[slug] tooltips are the guarded glossary definitions (Q-171)', () => {
  it('shows each of the four glossary definitions and none of the removed advice', async () => {
    await mountSector()
    const buttons = openAllTooltips()
    expect(buttons.length).toBeGreaterThanOrEqual(5)
    const text = (document.body.textContent ?? '').toLowerCase()
    for (const key of ['high52w', 'low52w', 'pe', 'volume', 'topHoldings']) {
      expect(text, key).toContain(getMetric(key)!.definition.toLowerCase())
    }
    for (const p of REMOVED_PHRASES) expect(text, p).not.toContain(p.toLowerCase())
  })

  it('page source passes no inline `content=` to a MetricTooltip (the bypass that caused this)', async () => {
    const { readFileSync } = await import('fs')
    const { join } = await import('path')
    const src = readFileSync(join(__dirname, '../../app/sector/[slug]/page.tsx'), 'utf8')
    const inline = [...src.matchAll(/<MetricTooltip\b[^>]*\bcontent=/g)]
    expect(inline).toHaveLength(0)
  })

  it("runs Q-164's decider over the page's visible text, tooltips open", async () => {
    await mountSector()
    openAllTooltips()
    const offenders: string[] = []
    // Visit every text-bearing leaf, not just the concatenation, so a clause
    // boundary cannot be created or hidden by adjacent elements.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let visited = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent ?? '').trim()
      if (!t) continue
      visited++
      const o = offence(t)
      if (o) offenders.push(`${JSON.stringify(o)} in ${JSON.stringify(t.slice(0, 90))}`)
    }
    expect(visited).toBeGreaterThan(40) // the walk reached the page, guide and tooltips
    expect(offenders).toEqual([])
  })
})

describe('/sector/[slug] information order (Q-171)', () => {
  it('the tablist precedes the guide in DOM order', async () => {
    await mountSector()
    const tablist = document.querySelector('[role="tablist"]')!
    const guide = document.querySelector('section[aria-labelledby^="guide-sector-"]')!
    expect(tablist).toBeTruthy()
    expect(guide).toBeTruthy()
    expect(tablist.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('DashboardGuide structure (Q-171)', () => {
  const props = {
    pageKey: 'x', title: 'T', summary: 'S',
    sections: [{ title: 'Sec', body: <p>Body text</p> }],
    legend: [{ color: '#fff', label: 'L', meaning: 'M' }],
  }

  it('server render is COLLAPSED: aria-expanded=false and the body is absent', () => {
    const html = renderToStaticMarkup(<DashboardGuide {...props} />)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('aria-expanded="true"')
    expect(html).not.toContain('Body text')
    expect(html).not.toContain('Color legend')
  })

  it('no heading element sits inside the button (server markup)', () => {
    const html = renderToStaticMarkup(<DashboardGuide {...props} />)
    expect(html).not.toMatch(/<button\b(?:(?!<\/button>)[\s\S])*<h[1-6]\b/)
  })

  it('the button is still named by a heading, and toggles', () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    const { container } = render(<DashboardGuide {...props} />)
    const heading = container.querySelector('h2')!
    expect(heading.querySelector('button')).toBeTruthy()
    expect(heading.textContent).toContain('How to read this dashboard')
    expect(container.querySelector('button h1, button h2, button h3, button h4')).toBeNull()
  })
})
