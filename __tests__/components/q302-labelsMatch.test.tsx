// @vitest-environment jsdom
/**
 * Q-302 — a label says what the figure beside it is. All values are invented.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BacktestPage from '@/app/backtest/page'
import InstrumentTable from '@/components/backtest/InstrumentTable'
import { LiveSignalsPanel } from '@/components/backtest/LiveSignalsPanel'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('LiveSignalsPanel: the "Data through" date', () => {
  async function line(dates: (string | null)[]) {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      instruments: dates.map((lastDate, i) => ({ ticker: `T${i}`, sector: 'Technology', action: 'HOLD', lastDate })),
    }))))
    const { container } = render(<LiveSignalsPanel />)
    await screen.findByText('T0')
    return Array.from(container.querySelectorAll('div')).find((d) => d.textContent?.startsWith('Data through'))!.textContent
  }

  it('is the date most instruments end on, with how many', async () => {
    const dates = [...Array(6).fill('2031-03-03'), '2031-03-05']
    expect(await line(dates)).toMatch(/^Data through 2031-03-03 \(6 of 7 instruments\) · /)
  })

  it('has no count when all end on the same date', async () => {
    expect(await line(Array(3).fill('2031-03-03'))).toMatch(/^Data through 2031-03-03 · /)
  })

  it('counts an instrument without a date, and takes the newer date on a tie', async () => {
    expect(await line(['2031-03-03', '2031-03-05', null])).toMatch(/^Data through 2031-03-05 \(1 of 3 instruments\) · /)
  })
})

describe('/backtest: with a filter, the universe note speaks of the list it picks from', () => {
  async function note(tickers: string, returned: string[]) {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const filtered = String(url).includes('tickers=')
      const names = filtered ? returned : []
      return Promise.resolve(json({
        computedAt: '2031-03-03T00:00:00Z',
        instruments: names.map((ticker) => ({ ticker, sector: 'Technology', candles: 900 })),
        results: names.map((ticker) => ({ ticker, sector: 'Technology', equityCurve: [], closedTrades: [] })),
      }))
    }))
    const { container } = render(<BacktestPage />)
    const input = screen.getByLabelText('Filter instruments:')
    fireEvent.change(input, { target: { value: tickers } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const text = () => Array.from(container.querySelectorAll('p')).find((p) => p.textContent?.startsWith('How these are measured'))!.textContent!
    await waitFor(() => expect(screen.getByText(/instruments? · Long only/).textContent).toContain(`${returned.length} instrument`))
    return text()
  }

  it.each([
    ['AAPL', ['AAPL']],
    ['BTC', ['BTC']],
    ['AAPL, ZZZZ', ['AAPL']],
    ['AAPL, MSFT', ['AAPL', 'MSFT']],
  ])('filter %s', async (typed, returned) => {
    const text = await note(typed, returned)
    expect(text).toContain('your filter picks from currently-listed S&P large-caps and BTC — a list with no delisted names, which flatters')
    expect(text).not.toMatch(/results are computed over/)
  })

  it.each([
    ['still running', () => new Promise<Response>(() => {})],
    ['failed', () => Promise.resolve(json({}, 500))],
  ])('a filtered request %s claims no computed results', async (_state, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer))
    const { container } = render(<BacktestPage />)
    const input = screen.getByLabelText('Filter instruments:')
    fireEvent.change(input, { target: { value: 'AAPL' } })
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    const text = container.textContent!
    expect(text).toContain('your filter picks from currently-listed S&P large-caps and BTC')
    expect(text).not.toMatch(/results are computed over/)
  })

  it('a filter that matched nothing claims no computed results', async () => {
    const text = await note('ZZZZ', [])
    expect(text).toContain('your filter picks from')
    expect(text).not.toMatch(/results are computed over/)
  })
})

describe('InstrumentTable: sorting follows the figures shown', () => {
  type Rows = Parameters<typeof InstrumentTable>[0]['results']
  const row = (ticker: string, over: Record<string, unknown>) => ({
    ticker, sector: 'Tech', totalReturn: 0.05, annualizedReturn: 0.01, sharpeRatio: 0.9, comparatorSharpe: 0.8,
    sharpeDiff: 0.1, sharpeDiffSE: 0.3, sharpeDiffZ: 0.3, avgGrossExposure: 0.03, maxDrawdown: 0.02, winRate: 0.6,
    totalTrades: 3, excessReturn: -0.1, unaffordableEntries: 0, ...over,
  })
  const order = (c: HTMLElement) => Array.from(c.querySelectorAll('tbody tr td:first-child')).map((td) => td.textContent!.slice(0, 3))
  const header = (name: string) => screen.getByRole('button', { name }).closest('th')!
  const press = (name: string) => fireEvent.click(within(header(name)).getByRole('button', { name }))

  function check(rows: unknown[], column: string, descending: string[], ascending: string[], first: 'descending' | 'ascending' = 'descending') {
    const { container } = render(<InstrumentTable results={rows as Rows} sectorColors={{}} />)
    for (const direction of first === 'descending' ? ['descending', 'ascending'] : ['ascending', 'descending']) {
      press(column)
      expect(header(column).getAttribute('aria-sort')).toBe(direction)
      expect(order(container)).toEqual(direction === 'descending' ? descending : ascending)
    }
  }

  it('Max DD: the worst first, -1% above -40%, and a row without a figure is last both ways', () => {
    check(
      [row('BIG', { maxDrawdown: 0.4 }), row('NON', { maxDrawdown: 0 }), row('LOW', { maxDrawdown: 0.01 })],
      'Max DD', ['LOW', 'BIG', 'NON'], ['BIG', 'LOW', 'NON'], 'ascending',
    )
  })

  it('Return: an untradeable row shows no figure, so it is last both ways', () => {
    check(
      [row('DWN', { totalReturn: -0.2 }), row('UNT', { totalReturn: 0, totalTrades: 0, unaffordableEntries: 7 }), row('UPP', { totalReturn: 0.3 })],
      'Return', ['UPP', 'DWN', 'UNT'], ['DWN', 'UPP', 'UNT'],
    )
  })

  it.each(['Sharpe', 'B&H Sharpe'])('%s: an unpaired row shows no figure, so it is last both ways', (column) => {
    check(
      [row('LOW', { sharpeRatio: 0.2, comparatorSharpe: 0.2 }), row('UNP', { sharpeRatio: 5, comparatorSharpe: 5, sharpeDiffSE: null }), row('TOP', { sharpeRatio: 1.5, comparatorSharpe: 1.5 })],
      column, ['TOP', 'LOW', 'UNP'], ['LOW', 'TOP', 'UNP'],
    )
  })
})

const candles = (step: number) => Array.from({ length: 60 }, (_, i) => {
  const close = 60_000 + i * step
  return { time: 1_700_000_000 + i * 86_400, open: close, high: close + 100, low: close - 100, close, volume: 1_000 }
})

describe('BtcQuantLab: EMA 20 vs 50 says where EMA20 is, not that it crossed', () => {
  it.each([[10, 'ABOVE EMA50'], [-10, 'BELOW EMA50']])('step %i', (step, label) => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
    render(<BtcQuantLab candles={candles(step)} />)
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/CROSS/)
  })
})

describe('BtcQuantLab: a failed derivatives request', () => {
  const ok = () => json({ fundingRate: 0.0001, openInterest: 5_000_000_000, source: 'OKX' })
  const fail = () => json({ error: 'rate_limit_exceeded' }, 429)
  const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  async function run(answers: (() => Response)[]) {
    vi.useFakeTimers()
    let n = 0
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(answers[Math.min(n++, answers.length - 1)]())))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<BtcQuantLab candles={candles(10)} />)
    await act(() => vi.advanceTimersByTimeAsync(0))
  }
  const poll = () => act(() => vi.advanceTimersByTimeAsync(30_000))

  it('is said in plain words, pointing below, without the server code', async () => {
    await run([fail])
    const box = screen.getByText(/could not be loaded/)
    expect(document.body.textContent).toContain('The page asks again every 30 seconds.')
    expect(document.body.textContent).not.toMatch(/rate_limit_exceeded|metrics:|still work/)
    expect(before(box, screen.getByRole('heading', { name: 'BTC indicators' }))).toBe(true)
  })

  it('does not speak of shown figures when the last answer had none', async () => {
    await run([() => json({ fundingRate: null, openInterest: null, longShortRatio: null, source: 'OKX' }), fail])
    await poll()
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('from the last answer')
  })

  it.each([['fundingRate', 0], ['openInterest', 5_000_000_000], ['longShortRatio', 1.4]])('one figure, %s, is enough to be from the last answer', async (figure, value) => {
    await run([() => json({ [figure]: value, source: 'OKX' }), fail])
    await poll()
    expect(document.body.textContent).toContain('from the last answer')
  })

  it('stays while the page asks again', async () => {
    await run([ok, fail, () => new Promise<Response>(() => {}) as never])
    await poll()
    await poll()
    expect(screen.getByText(/could not be refreshed/)).toBeInTheDocument()
  })

  it('says the shown figures are earlier ones when a refresh fails, and clears on success', async () => {
    await run([ok, fail, ok])
    await poll()
    expect(screen.getByText(/could not be refreshed/).textContent).toContain('from the last answer')
    expect(screen.getByText('$5.00B')).toBeInTheDocument()
    await poll()
    expect(screen.queryByText(/could not be/)).toBeNull()
  })
})
