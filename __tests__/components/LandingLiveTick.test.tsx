// @vitest-environment jsdom
/**
 * Q-145 (red-team Q145-R1) — drive the REAL landing page with a live tick that
 * carries a price and no change, after a REST quote that had one.
 *
 * The red-team made the page keep the previous change (a stale move shown as
 * live) and every test stayed green, because nothing drove a tick through the
 * page. This one does: the multiplexed stream is a controllable EventSource,
 * and the assertion is on the rendered counts.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A STABLE toast object: the page's REST fetch is a useCallback on showToast,
// so a fresh vi.fn() per render re-ran the boot fetch on every render and
// overwrote the tick under test with the REST row.
const { toast } = vi.hoisted(() => ({ toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
vi.mock('@/hooks/useErrorToast', () => ({ useErrorToast: () => toast }))

type Listener = (evt: { data: string }) => void

class ControlledEventSource {
  static last: ControlledEventSource | null = null
  onmessage = null; onerror = null; onopen: (() => void) | null = null; readyState = 1
  private listeners = new Map<string, Listener[]>()
  constructor(public url: string) { ControlledEventSource.last = this }
  addEventListener(type: string, fn: Listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]) }
  removeEventListener() {}
  close() {}
  emit(type: string, data: unknown) { for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) }) }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

afterEach(() => { cleanup(); vi.unstubAllGlobals(); ControlledEventSource.last = null })

const count = (stats: HTMLElement, label: string) => within(stats).getByText(label).previousElementSibling?.textContent ?? ''

describe('landing page — a live tick with no change', () => {
  // Red-team Q145-R2-8: both market states, so a "keep the old change while the
  // market is closed" variant cannot pass.
  it.each([true, false])('renders the sector as having no change data, never its previous change or 0.00% (market open: %s)', async (marketOpen) => {
    vi.stubGlobal('EventSource', ControlledEventSource)
    // Synthetic quotes: XLK and XLE have a change; the other nine have no quote.
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(String(url).startsWith('/api/prices')
      ? json({ quotes: [{ ticker: 'XLK', price: 250, change: 2.5, changePct: 1.01 }, { ticker: 'XLE', price: 90, change: -0.45, changePct: -0.5 }] })
      : json({ briefs: [] }))))
    const { default: Page } = await import('@/app/page')
    render(<Page />)
    const stats = await screen.findByLabelText('Market overview stats')
    await waitFor(() => expect(count(stats, 'Sectors up today')).toMatch(/^1\//))
    expect(count(stats, 'No change data')).toMatch(/^9\//)

    await waitFor(() => expect(ControlledEventSource.last).not.toBeNull())
    act(() => {
      ControlledEventSource.last!.emit('quote', {
        ticker: 'XLK', price: 252, change: null, changePct: null, marketOpen,
        timestamp: '2026-10-19T15:00:00.000Z', quoteTime: '2026-10-19T14:59:58.000Z',
      })
    })

    // XLK's previous +1.01% must not survive the tick, and must not become a FLAT 0.00%.
    await waitFor(() => expect(count(stats, 'No change data')).toMatch(/^10\//))
    expect(count(stats, 'Sectors up today')).toMatch(/^0\//)
    expect(count(stats, 'Flat (0.00%)')).toMatch(/^0\//)
    expect(count(stats, 'Sectors down today')).toMatch(/^1\//)
  })
})

describe('landing page — what the status pill may claim (Q-209)', () => {
  const NOW = Date.parse('2026-12-23T15:30:00Z')
  async function pill() {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    vi.stubGlobal('EventSource', ControlledEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(json(String(url).startsWith('/api/prices') ? { quotes: [] } : { briefs: [] }))))
    const { default: Page } = await import('@/app/page')
    render(<Page />)
    await waitFor(() => expect(ControlledEventSource.last).not.toBeNull())
    const es = ControlledEventSource.last as ControlledEventSource | null
    if (!es) throw new Error('the page opened no stream')
    act(() => es.onopen?.())
    const quote = (ticker: string, secondsAgo: number | null, marketOpen: boolean | null) => act(() => es.emit('quote', {
      ticker, price: 250, change: 1, changePct: 0.4, marketOpen, timestamp: new Date(NOW).toISOString(), quoteTime: secondsAgo === null ? null : new Date(NOW - secondsAgo * 1000).toISOString(),
    }))
    return { es, quote, drop: () => act(() => (es as unknown as { onerror: () => void }).onerror()), text: () => screen.getAllByRole('status')[0].textContent }
  }
  afterEach(() => { vi.useRealTimers() })

  it('LIVE needs a trade of the last two minutes, from any of the funds, and a connection', async () => {
    const { quote, drop, text } = await pill()
    expect(text()).toBe('CONNECTING·Awaiting first tick…')
    quote('XLK', 121, true)
    expect(text()).toMatch(/^MARKET OPEN.*last trade Dec 23, 10:27 AM EST/)
    quote('XLE', 30, true)
    expect(text()).toMatch(/^LIVE.*last trade Dec 23, 10:29 AM EST/)
    quote('XLF', 3_600, true)
    expect(text()).toMatch(/^LIVE/)
    drop()
    expect(text()).toMatch(/^CONNECTING.*last trade/)
  })

  it('an outage reads DEGRADED with its reason, through a reconnect, until the next price', async () => {
    const { es, quote, drop, text } = await pill()
    quote('XLK', 5, true)
    act(() => es.emit('degraded', { message: 'The last two price updates failed.' }))
    expect(text()).toMatch(/^DEGRADED·last trade Dec 23, 10:29 AM ESTThe last two price updates failed\.$/)
    drop()
    expect(text()).toMatch(/^DEGRADED/)
    expect(screen.getAllByRole('status')[0].outerHTML).not.toMatch(/emerald|pulse/)
    quote('XLK', 2, true)
    expect(text()).toMatch(/^CONNECTING/)
    act(() => es.onopen?.())
    expect(text()).toMatch(/^LIVE.*EST$/)
  })

  it('says what a quote leaves out: the trade time, or whether its market is open', async () => {
    const { quote, text } = await pill()
    quote('XLK', null, true)
    expect(text()).toBe('MARKET OPEN·trade time not reported')
    cleanup()
    const other = await pill()
    other.quote('XLK', 5, null)
    expect(other.text()).toMatch(/^HOURS UNKNOWN/)
  })

  it('a closed market reads MARKET CLOSED, also when only the stream says so', async () => {
    const { es, quote, text } = await pill()
    quote('XLK', 5, false)
    expect(text()).toMatch(/^MARKET CLOSED/)
    quote('XLK', 5, true)
    act(() => es.emit('market_state', { open: false }))
    expect(text()).toMatch(/^MARKET CLOSED/)
  })
})
