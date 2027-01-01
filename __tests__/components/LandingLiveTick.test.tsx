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
import { SECTORS } from '@/lib/sectors'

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
  const FUNDS = [...SECTORS.map((s) => s.etf), 'SPY', 'QQQ']
  async function pill(rest: unknown[] = [], hang = false) {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    vi.stubGlobal('EventSource', ControlledEventSource)
    vi.stubGlobal('fetch', vi.fn((url: string) => (hang ? new Promise(() => {}) : Promise.resolve(json(String(url).startsWith('/api/prices') ? { quotes: rest } : { briefs: [] })))))
    const { default: Page } = await import('@/app/page')
    render(<Page />)
    await waitFor(() => expect(ControlledEventSource.last).not.toBeNull())
    const es = ControlledEventSource.last as ControlledEventSource | null
    if (!es) throw new Error('the page opened no stream')
    act(() => es.onopen?.())
    const send = (ticker: string, secondsAgo: number | null, marketOpen: boolean | null) => es.emit('quote', {
      ticker, price: 250, change: 1, changePct: 0.4, marketOpen, timestamp: new Date(NOW).toISOString(), quoteTime: secondsAgo === null ? null : new Date(NOW - secondsAgo * 1000).toISOString(),
    })
    const quote = (ticker: string, secondsAgo: number | null, marketOpen: boolean | null) => act(() => send(ticker, secondsAgo, marketOpen))
    /** One batch, as the stream sends it: every fund of the page. */
    const batch = (secondsAgo: number | null, marketOpen: boolean | null) => act(() => FUNDS.forEach((t) => send(t, secondsAgo, marketOpen)))
    return { es, quote, batch, drop: () => act(() => (es as unknown as { onerror: () => void }).onerror()), text: () => screen.getAllByRole('status')[0].textContent }
  }
  afterEach(() => { vi.useRealTimers() })

  it('LIVE needs a trade of the last two minutes from most of the funds, and a connection', async () => {
    const { quote, batch, drop, text } = await pill()
    expect(text()).toBe('WAITING FOR PRICES·Awaiting first tick…')
    batch(121, true)
    expect(text()).toMatch(/^MARKET OPEN.*last trade Dec 23, 10:27 AM EST/)
    // Six of thirteen are not most of them, seven are.
    FUNDS.slice(0, 6).forEach((t) => quote(t, 30, true))
    expect(text()).toMatch(/^MARKET OPEN.*10:27 AM EST/)
    quote(FUNDS[6], 30, true)
    expect(text()).toMatch(/^LIVE.*last trade Dec 23, 10:29 AM EST/)
    quote('SPY', 3_600, true)
    expect(text()).toMatch(/^LIVE/)
    drop()
    expect(text()).toMatch(/^CONNECTING.*last trade/)
  })

  it('twelve of thirteen funds stop: not LIVE, and each of their cards says how old its price is (Q-188)', async () => {
    const { quote, batch, text } = await pill()
    batch(1_200, true)
    quote('XLK', 5, true)
    expect(text()).toMatch(/^MARKET OPEN.*last trade Dec 23, 10:10 AM EST/)
    const card = (etf: string) => screen.getAllByRole('link').find((a) => a.textContent?.includes(etf) && a.textContent.includes('prev close → last'))?.textContent
    for (const { etf } of SECTORS) {
      if (etf === 'XLK') expect(card(etf), etf).not.toMatch(/last trade/)
      else expect(card(etf), etf).toMatch(/last trade Dec 23, 10:10 AM EST/)
    }
  })

  it('a fund without a price counts as one that stopped (Q-188)', async () => {
    const { quote, text } = await pill()
    FUNDS.slice(0, 6).forEach((t) => quote(t, 30, true))
    FUNDS.slice(6, 12).forEach((t) => quote(t, 1_200, true))
    expect(text()).toMatch(/^MARKET OPEN.*10:10 AM EST/)
  })

  it('a fund the stream leaves out keeps the time of its first answer (Q-188)', async () => {
    const boot = (ticker: string, quoteTime: string | null) => ({ ticker, price: 90, change: 1, changePct: 1.12, quoteTime })
    const { quote } = await pill([boot('XLE', new Date(NOW - 300_000).toISOString()), boot('XLF', new Date(NOW - 299_000).toISOString()), boot('XLV', null)])
    FUNDS.filter((t) => !['XLE', 'XLF', 'XLV'].includes(t)).forEach((t) => quote(t, 0, true))
    expect(screen.getAllByText(/last trade/).filter((e) => !e.closest('[role=status]')).map((e) => e.textContent)).toEqual(['last trade Dec 23, 10:25 AM EST'])
    expect(screen.getAllByText('trade time not reported')).toHaveLength(1)
    expect(screen.queryByText('no price received')).toBeNull()
  })

  it.each([
    ['in the stream', []],
    ['only in the first answer', [{ ticker: 'QQQ', price: 90, change: 1, changePct: 1.12, quoteTime: new Date(NOW).toISOString() }]],
  ])('the sector funds are late when an index fund is newer, %s (Q-188)', async (_where, rest) => {
    const { quote } = await pill(rest)
    SECTORS.forEach(({ etf }) => quote(etf, 300, true))
    if (rest.length === 0) quote('SPY', 0, true)
    expect(screen.getAllByText(/^last trade/).filter((e) => !e.closest('[role=status]'))).toHaveLength(SECTORS.length)
  })

  it('says nothing about missing prices while the first request runs (Q-188)', async () => {
    const { quote } = await pill([], true)
    quote('XLK', 5, true)
    expect(screen.queryByText('no price received')).toBeNull()
  })

  it('most funds without any price: neither LIVE nor open, and the cards say so (Q-188)', async () => {
    const { quote, text } = await pill()
    quote('XLK', 5, true)
    expect(text()).toBe('WAITING FOR PRICES·1 of 13 funds have sent a price')
    const notes = screen.getAllByText('no price received')
    expect(notes).toHaveLength(SECTORS.length - 1)
    // The grey box of a price that is still loading would contradict the note.
    for (const note of notes) expect(note.closest('a')!.querySelector('.animate-pulse')).toBeNull()
  })

  it('an outage reads DEGRADED with its reason, through a reconnect, until the next price', async () => {
    const { es, quote, batch, drop, text } = await pill()
    batch(5, true)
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
    const { batch, text } = await pill()
    batch(null, true)
    expect(text()).toBe('MARKET OPEN·trade time not reported')
    cleanup()
    const other = await pill()
    other.batch(5, null)
    expect(other.text()).toMatch(/^HOURS UNKNOWN/)
  })

  it('a closed market reads MARKET CLOSED, also when only the stream says so', async () => {
    const { es, batch, text } = await pill()
    batch(5, false)
    expect(text()).toMatch(/^MARKET CLOSED/)
    batch(5, true)
    act(() => es.emit('market_state', { open: false }))
    expect(text()).toMatch(/^MARKET CLOSED/)
  })
})
