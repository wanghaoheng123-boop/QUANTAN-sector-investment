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

const BLOCKS = 'p, li, td, th, h1, h2, h3, h4, h5, h6, button, [role="tooltip"]'
const ATTRS = ['aria-label', 'title', 'alt']

/** Three passes: text leaves, the JOINED text of each block element (a phrase split by <strong> is one clause), and accessible-name attributes. */
function wordingOffenders(root: Element): { offenders: string[]; visited: number } {
  const offenders: string[] = []
  let visited = 0
  const check = (kind: string, t: string) => {
    t = t.replace(/\s+/g, ' ').trim()
    if (!t) return
    visited++
    const o = offence(t)
    if (o) offenders.push(`${kind} ${JSON.stringify(o)} in ${JSON.stringify(t.slice(0, 90))}`)
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) check('leaf', n.textContent ?? '')
  for (const el of Array.from(root.querySelectorAll(BLOCKS))) check('block', el.textContent ?? '')
  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const a of ATTRS) { const v = el.getAttribute(a); if (v) check(a, v) }
  }
  return { offenders, visited }
}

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

  it("runs the shared decider over the page's visible text, attributes and joined blocks", async () => {
    await mountSector()
    openAllTooltips()
    // Reach BEFORE verdict: the guide is collapsed by default now, so expand it
    // explicitly, and require the tooltips to be open. A walk that never saw
    // the guide body or the tooltips would pass on a page full of advice.
    const guideButton = document.querySelector<HTMLButtonElement>('section[aria-labelledby^="guide-sector-"] button[aria-expanded]')!
    act(() => { fireEvent.click(guideButton) })
    expect(document.querySelector('[id^="guide-sector-"][id$="-content"]')).toBeTruthy()
    expect(document.querySelectorAll('[role="tooltip"]').length).toBeGreaterThanOrEqual(5)
    const { offenders, visited } = wordingOffenders(document.body)
    expect(visited).toBeGreaterThan(60)
    expect(offenders).toEqual([])
    // Q-298: on a holiday or before the open the last move is not of today.
    expect(document.body.textContent).toMatch(/the session move/)
    expect(document.body.textContent).not.toMatch(/today[’']s (session )?move|moved today|describes today/)
    // The list is typed by hand; five of eleven sectors hold larger names that it leaves out.
    expect(document.body.textContent).toContain('Selected holdings:')
    expect(document.body.textContent).not.toMatch(/top holdings/i)
  })

  it('the walk catches a phrase SPLIT by inline markup and one in an attribute (plants)', () => {
    const host = document.createElement('div')
    host.innerHTML = '<p>Rated strong buy <strong>signal</strong> today</p><button aria-label="Sell premium now">x</button>'
    // The leaf-only walk this replaces sees "Rated strong buy ", "signal", " today".
    const leafOnly = Array.from(host.querySelectorAll('p *, p')).flatMap((el) =>
      Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => offence((n.textContent ?? '').trim())))
    expect(leafOnly.every((o) => o === null)).toBe(true)
    const { offenders } = wordingOffenders(host)
    expect(offenders.some((o) => o.includes('strong buy'))).toBe(true)
    expect(offenders.some((o) => o.includes('aria-label'))).toBe(true)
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
    pageKey: 'x', title: 'T', summary: 'Summary-line',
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

  it('a WIDE first visit stays collapsed after mount; only a stored "open" opens it (R2)', () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    window.matchMedia = ((q: string) => ({ matches: false, media: q })) as typeof window.matchMedia
    const first = render(<DashboardGuide {...props} />)
    expect(first.container.querySelector('button')!.getAttribute('aria-expanded')).toBe('false')
    first.unmount()
    storage.setItem('quantan-guide-x', 'open')
    const second = render(<DashboardGuide {...props} />)
    expect(second.container.querySelector('button')!.getAttribute('aria-expanded')).toBe('true')
  })

  it('the summary is a described-by paragraph AFTER the heading, not part of its name (R7)', () => {
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
    const { container } = render(<DashboardGuide {...props} />)
    const h2 = container.querySelector('h2')!
    expect(h2.textContent).not.toContain('Summary-line')
    const summary = container.querySelector('p[id$="-summary"]')!
    expect(summary.textContent).toBe('Summary-line')
    expect(h2.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.querySelector('button')!.getAttribute('aria-describedby')).toBe(summary.id)
  })
})

it('on a phone the time frames stand below the tabs, not squeezed beside them (Q-278)', async () => {
  await mountSector()
  const tabs = document.querySelector('[role="tablist"]')!
  const frames = [...document.querySelectorAll('button[aria-pressed]')].find((b) => b.textContent === '6M')!.parentElement!
  // Beside the tabs they were a column of 15 buttons, 434 px high at 320 px.
  const row = frames.parentElement!
  expect(row.contains(tabs)).toBe(true)
  expect([...row.classList]).toEqual(['flex', 'flex-col', 'items-start', 'gap-2', 'md:flex-row', 'md:items-center', 'md:justify-between'])
  expect([...frames.classList]).toEqual(expect.arrayContaining(['flex-wrap', 'md:justify-end']))
})
