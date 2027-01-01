// @vitest-environment jsdom
/**
 * Q-296 — the search box: results belong to the text they were asked for, Enter
 * opens what the list shows, and the list is worked from the keyboard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ push: vi.fn(), path: '/' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => nav.path,
}))

import GlobalSearch from '@/components/GlobalSearch'

const RECENT = 'quantan_recent_searches'
const store = new Map<string, string>()

interface Call {
  q: string
  answer: (body: unknown, status?: number) => Promise<void>
  fail: () => Promise<void>
}
let calls: Call[] = []

const row = (symbol: string, shortname = `${symbol} name`) => ({ symbol, shortname, exchange: `${symbol} venue`, typeDisp: `${symbol} type` })
const APPLE = { quotes: [row('AAPL', 'Apple Inc.'), row('APLE', 'Apple Hospitality')] }

beforeEach(() => {
  vi.useFakeTimers()
  nav.push.mockClear()
  nav.path = '/'
  calls = []
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
  })
  // Ignores the abort signal, so a late answer does arrive.
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise((resolve, reject) => {
    calls.push({
      q: new URL(url, 'http://x').searchParams.get('q') ?? '',
      answer: async (body, status = 200) => { await act(async () => { resolve({ ok: status < 300, status, json: async () => body }) }) },
      fail: async () => { await act(async () => { reject(new Error('offline')) }) },
    })
  })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const box = () => screen.getByLabelText<HTMLInputElement>('Search stocks and ETFs')
const type = (text: string) => { act(() => { box().focus() }); fireEvent.change(box(), { target: { value: text } }) }
const press = (key: string, target: Element = box()) => fireEvent.keyDown(target, { key })
const wait = (ms = 280) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Type, let the search be sent, answer it. */
const search = async (text: string, body: unknown, status?: number) => {
  type(text)
  await wait()
  await calls.at(-1)!.answer(body, status)
}
const opened = () => nav.push.mock.calls.map((c) => c[0])
const spinner = () => document.querySelector('.animate-spin')
const options = () => screen.queryAllByRole('option')
const selected = () => options().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.textContent)
/** Enter marked the first row and said so; the next Enter opens it, once there was time to see that. */
const marksThenOpens = async (symbol: string) => {
  expect(opened()).toEqual([])
  expect(selected()).toEqual([options()[0].textContent])
  expect(screen.getByRole('status')).toHaveTextContent(`Enter opens ${symbol}`)
  await wait(499)
  press('Enter')
  expect(opened()).toEqual([])
  await wait(1)
  press('Enter')
  expect(opened()).toEqual([`/stock/${symbol}`])
}
const leave = () => act(() => { box().blur() })
const NO_MATCHES = /No Yahoo matches/

describe('Enter', () => {
  it('a name marks the first result and the next Enter opens it, not a page named after the name (fault A)', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Enter')
    await marksThenOpens('AAPL')
  })

  // SQ, X and WBA are no longer listed; Yahoo lists funds with such letters in their symbol or name.
  it.each(['SQ', 'sq'])('a symbol Yahoo does not list never opens another security unseen: %s', async (typed) => {
    render(<GlobalSearch />)
    type(typed)
    press('Enter')
    await calls[0].answer({ quotes: [row('SQQQ', 'SQ Short Fund'), row('ZZZ')] })
    await marksThenOpens('SQQQ')
  })

  it('a row chosen with an arrow key opens without a pause, and the hint goes', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Enter')
    press('ArrowDown')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    press('Enter')
    expect(opened()).toEqual(['/stock/APLE'])
  })

  it.each([['another text', () => type('appl')], ['Escape', () => press('Escape')]])('the hint ends with %s', async (_, end) => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Enter')
    end()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('a second search goes on when the page of the first one appears', async () => {
    const view = render(<GlobalSearch />)
    await search('aapl', APPLE)
    press('Enter')
    type('msft')
    press('Enter')
    nav.path = '/stock/AAPL'
    view.rerender(<GlobalSearch />)
    await calls.at(-1)!.answer({ quotes: [row('MSFT')] })
    expect(opened()).toEqual(['/stock/AAPL', '/stock/MSFT'])
  })

  it('a key held down is one Enter', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Enter')
    fireEvent.keyDown(box(), { key: 'Enter', repeat: true })
    await marksThenOpens('AAPL')
  })

  it('marks the first row also after Escape closed the list', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Escape')
    expect(options()).toHaveLength(0)
    press('Enter')
    await marksThenOpens('AAPL')
  })

  it('waits two and a half seconds for the answer, then opens the text as a symbol', async () => {
    render(<GlobalSearch />)
    type('msft')
    press('Enter')
    await wait(1_000)
    press('Enter')
    await wait(1_499)
    expect(opened()).toEqual([])
    await wait(1)
    expect(opened()).toEqual(['/stock/MSFT'])
  })

  it('a name cannot open as a symbol, so its Enter waits on', async () => {
    render(<GlobalSearch />)
    type('home depot')
    press('Enter')
    await wait(9_000)
    await calls[0].answer({ quotes: [row('HD', 'Home Depot'), row('ZZZ')] })
    await marksThenOpens('HD')
  })

  it('capitals do not skip a list that has arrived', async () => {
    render(<GlobalSearch />)
    await search('APPLE', APPLE)
    press('Enter')
    await marksThenOpens('AAPL')
  })

  it('results of another text are neither shown nor opened (fault B)', async () => {
    render(<GlobalSearch />)
    await search('apple inc', APPLE)
    type('general electric')
    expect(screen.queryByText('Apple Inc.')).toBeNull()
    press('Enter')
    expect(opened()).toEqual([])
    await wait()
    await calls.at(-1)!.answer({ quotes: [row('GE')] })
    await marksThenOpens('GE')
  })

  it('a late answer to an older text is dropped', async () => {
    render(<GlobalSearch />)
    type('apple')
    await wait()
    type('general')
    await wait()
    await calls[1].answer({ quotes: [row('GE', 'General')] })
    await calls[0].answer(APPLE)
    expect(screen.queryByText('Apple Inc.')).toBeNull()
    expect(screen.getByText('General')).toBeInTheDocument()
    expect(spinner()).toBeNull()
  })

  it('pressed once before the answer, it marks the first row when the answer comes', async () => {
    render(<GlobalSearch />)
    type('apple')
    press('Enter')
    await wait()
    expect(selected()).toEqual([])
    await calls[0].answer(APPLE)
    await marksThenOpens('AAPL')
  })

  it.each([
    ['a change of text', () => type('appl')],
    ['Escape', () => press('Escape')],
    ['leaving the box', () => leave()],
    ['another page', (again: () => void) => { nav.path = '/desk'; again() }],
  ])('a waiting Enter is cancelled by %s', async (_, cancel) => {
    const view = render(<GlobalSearch />)
    type('apple')
    press('Enter')
    cancel(() => view.rerender(<GlobalSearch />))
    await wait(3_000)
    await calls.at(-1)!.answer(APPLE)
    expect(opened()).toEqual([])
    expect(selected()).toEqual([])
  })

  it('a waiting Enter ends with the box', async () => {
    const view = render(<GlobalSearch />)
    type('apple')
    press('Enter')
    view.unmount()
    await wait(3_000)
    expect(opened()).toEqual([])
  })

  it('a space typed after Enter is not a change of text', async () => {
    render(<GlobalSearch />)
    type('apple')
    press('Enter')
    type('apple ')
    await wait()
    await calls.at(-1)!.answer(APPLE)
    await marksThenOpens('AAPL')
  })

  it.each([['3M', 'MMM'], ['COCA-COLA', 'KO'], ['APPLE', 'AAPL'], ['Amazon.com', 'AMZN']])(
    'capitals, digits, hyphens and dots are in names too, so a quick Enter waits: %s', async (typed, first) => {
      render(<GlobalSearch />)
      type(typed)
      press('Enter')
      expect(opened()).toEqual([])
      await calls[0].answer({ quotes: [row(first), row('ZZZ')] })
      await marksThenOpens(first)
    })

  it('Enter sends the search without the typing pause, and only once', async () => {
    render(<GlobalSearch />)
    type('MSFT')
    expect(calls).toHaveLength(0)
    press('Enter')
    press('Enter')
    await wait(1000)
    expect(calls.map((c) => c.q)).toEqual(['MSFT'])
    await calls[0].answer({ quotes: [row('ZZZ'), row('MSFT')] })
    expect(opened()).toEqual(['/stock/MSFT'])
  })

  it.each([['^N225', '%5EN225'], ['EURUSD=X', 'EURUSD%3DX'], ['gc=f', 'GC%3DF']])('no name has such a mark, so it opens at once: %s', (typed, path) => {
    render(<GlobalSearch />)
    type(typed)
    press('Enter')
    expect(opened()).toEqual([`/stock/${path}`])
  })

  it.each([
    ['msft', 'MSFT', 'MSFT'], ['brk-b', 'BRK-B', 'BRK.B'], ['vix', '^VIX', '%5EVIX'],
    ['Nvda', 'NVDA', 'NVDA'], ['^n225', '^N225', '%5EN225'],
  ])('the exact symbol wins over the first row: %s', async (typed, listed, path) => {
    render(<GlobalSearch />)
    await search(typed, { quotes: [row('ZZZ'), row(listed)] })
    press('Enter')
    expect(opened()).toEqual([`/stock/${path}`])
  })

  it.each([
    ['empty', async () => calls[0].answer({ quotes: [] })],
    ['refused', async () => calls[0].answer({ error: 'rate_limited' }, 429)],
    ['unreachable', async () => calls[0].fail()],
  ])('opens the text as a symbol when the answer is %s, and not before', async (_, answer) => {
    render(<GlobalSearch />)
    type('zzzq')
    press('Enter')
    await wait()
    expect(opened()).toEqual([])
    await answer()
    expect(opened()).toEqual(['/stock/ZZZQ'])
  })

  it('a name without matches opens nothing', async () => {
    render(<GlobalSearch />)
    await search('no such firm', { quotes: [] })
    press('Enter')
    expect(opened()).toEqual([])
  })

  it.each(['Enter', 'ArrowDown', 'ArrowUp'])('%s that picks a character in an input method is left alone', async (key) => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    fireEvent.keyDown(box(), { key, isComposing: true })
    expect(opened()).toEqual([])
    expect(selected()).toEqual([])
  })
})

describe('keyboard and list', () => {
  it('arrows move the highlight, wrap, and Enter opens the row', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    expect(box()).toHaveAttribute('role', 'combobox')
    expect(box()).toHaveAttribute('aria-expanded', 'true')
    expect(box().getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
    expect(selected()).toEqual([])
    expect(box()).not.toHaveAttribute('aria-activedescendant')
    press('ArrowDown')
    press('ArrowDown')
    expect(selected()).toEqual([expect.stringContaining('APLE')])
    expect(box().getAttribute('aria-activedescendant')).toBe(options()[1].id)
    press('ArrowDown')
    expect(selected()).toEqual([expect.stringContaining('AAPL')])
    press('ArrowUp')
    press('Enter')
    expect(opened()).toEqual(['/stock/APLE'])
  })

  it('ArrowUp from the text goes to the last row', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('ArrowUp')
    expect(selected()).toEqual([expect.stringContaining('APLE')])
  })

  it('the highlight does not outlast its text', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('ArrowDown')
    press('ArrowDown')
    await search('apple i', APPLE)
    expect(selected()).toEqual([])
  })

  it('Escape closes and keeps the text, a second one clears it (fault C)', async () => {
    const outside = vi.fn()
    document.addEventListener('keydown', outside)
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('Escape')
    expect(options()).toEqual([])
    expect(box()).toHaveAttribute('aria-expanded', 'false')
    expect(box()).toHaveValue('apple')
    press('Escape')
    expect(box()).toHaveValue('')
    // The mobile menu closes on Escape: it must only get the one that had nothing left to do.
    expect(outside).not.toHaveBeenCalled()
    press('Escape')
    expect(outside).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', outside)
  })

  it.each([['ArrowDown', () => press('ArrowDown')], ['a click in the box', () => fireEvent.click(box())]])(
    'a closed list opens again with %s', async (_, reopen) => {
      render(<GlobalSearch />)
      await search('apple', APPLE)
      press('Escape')
      reopen()
      expect(options()).toHaveLength(2)
    })

  it('closes when focus leaves, not when it moves inside (fault C)', async () => {
    store.set(RECENT, JSON.stringify([row('AAPL')]))
    render(<><GlobalSearch /><button type="button">elsewhere</button></>)
    act(() => { box().focus() })
    act(() => { screen.getByLabelText('Remove AAPL from recent searches').focus() })
    expect(options()).toHaveLength(1)
    act(() => { screen.getByText('elsewhere').focus() })
    expect(options()).toEqual([])
  })

  it('stays open when only the window loses focus', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    fireEvent.focusOut(box())
    expect(options()).toHaveLength(2)
  })

  it('scrolls the highlighted row into view', async () => {
    const seen: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.id) }
    render(<GlobalSearch />)
    await search('apple', APPLE)
    press('ArrowUp')
    expect(seen).toEqual([options()[1].id])
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('Escape on a remove button closes the list', () => {
    store.set(RECENT, JSON.stringify([row('AAPL')]))
    render(<GlobalSearch />)
    act(() => { box().focus() })
    press('Escape', screen.getByLabelText('Remove AAPL from recent searches'))
    expect(options()).toEqual([])
  })

  it('the list is not a Tab stop, though it scrolls', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    expect(screen.getByRole('listbox')).toHaveAttribute('tabindex', '-1')
  })

  it('a press on the list does not take the focus', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    expect(fireEvent.mouseDown(options()[0])).toBe(false)
  })

  it('a click opens the row and remembers it', async () => {
    render(<GlobalSearch />)
    await search('apple', APPLE)
    fireEvent.click(options()[1])
    expect(opened()).toEqual(['/stock/APLE'])
    expect(options()).toEqual([])
    expect(box()).toHaveValue('')
    expect(JSON.parse(store.get(RECENT)!)).toEqual([row('APLE', 'Apple Hospitality')])
  })

  it('recent searches are rows too; their remove buttons are outside the list', () => {
    store.set(RECENT, JSON.stringify([row('AAPL'), row('MSFT')]))
    render(<GlobalSearch />)
    act(() => { box().focus() })
    const remove = screen.getByLabelText('Remove AAPL from recent searches')
    expect(remove.closest('[role="listbox"]')).toBeNull()
    act(() => { remove.focus() })
    fireEvent.click(remove)
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('MSFT')])
    expect(box()).toHaveFocus()
    press('ArrowDown')
    press('Enter')
    expect(opened()).toEqual(['/stock/MSFT'])
  })
})

describe('what the box says', () => {
  it('clearing stops the spinner and removes the error (fault D)', async () => {
    render(<GlobalSearch />)
    await search('bank', { error: 'rate_limited' }, 429)
    expect(screen.getByRole('status')).toHaveTextContent('Too many searches')
    type('')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    type('bank')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(spinner()).not.toBeNull()
    await wait()
    type('')
    await wait()
    expect(spinner()).toBeNull()
  })

  it('Enter on a symbol leaves no spinner behind (fault D)', async () => {
    render(<GlobalSearch />)
    type('^N225')
    await wait()
    press('Enter')
    expect(spinner()).toBeNull()
  })

  it('an error does not stay on the next page (fault D)', async () => {
    const view = render(<GlobalSearch />)
    await search('bank', { error: 'rate_limited' }, 429)
    leave()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    act(() => { nav.path = '/desk'; view.rerender(<GlobalSearch />) })
    act(() => { box().focus() })
    expect(box()).toHaveValue('')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('a new page does not wipe what is being typed', () => {
    const view = render(<GlobalSearch />)
    type('next')
    act(() => { nav.path = '/stock/AAPL'; view.rerender(<GlobalSearch />) })
    expect(box()).toHaveValue('next')
  })

  it('says "no matches" only once the answer is empty (fault E)', async () => {
    render(<GlobalSearch />)
    const said = screen.getByRole('status')
    type('zzzq')
    expect(screen.queryByText(NO_MATCHES)).toBeNull()
    expect(spinner()).not.toBeNull()
    await wait()
    expect(screen.queryByText(NO_MATCHES)).toBeNull()
    await calls[0].answer({ quotes: [] })
    // A screen reader says what changes in this place, which is there from the start.
    expect(said).toContainElement(screen.getByText(NO_MATCHES))
    expect(spinner()).toBeNull()
  })

  it('an outage is not "no matches"', async () => {
    render(<GlobalSearch />)
    await search('zzzq', { degraded: true, error: { message: 'Search is down.' } })
    expect(screen.getByRole('status')).toHaveTextContent('Search is down.')
    expect(screen.queryByText(NO_MATCHES)).toBeNull()
  })

  it('a partial answer keeps its rows beside the notice', async () => {
    render(<GlobalSearch />)
    await search('apple', { ...APPLE, degraded: true, error: { message: 'Partial.' } })
    expect(screen.getByRole('status')).toHaveTextContent('Partial.')
    press('Enter')
    await marksThenOpens('AAPL')
  })
})

describe('Cmd/Ctrl-K', () => {
  const chord = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { key: 'k', cancelable: true, ...init })
    act(() => { document.dispatchEvent(e) })
    return e.defaultPrevented
  }

  it.each([{ metaKey: true }, { ctrlKey: true }])('focuses the box and opens it: %o', (init) => {
    render(<GlobalSearch />)
    expect(chord(init)).toBe(true)
    expect(box()).toHaveFocus()
    expect(screen.getByText(/Yahoo results/)).toBeInTheDocument()
  })

  it('does nothing when the box is hidden', () => {
    render(<GlobalSearch />)
    // A browser does not focus what is not displayed.
    box().focus = () => {}
    expect(chord({ metaKey: true })).toBe(false)
    expect(screen.queryByText(/Yahoo results/)).toBeNull()
  })

  it('is not heard by the box in the mobile menu', () => {
    render(<GlobalSearch onNavigate={() => {}} />)
    expect(chord({ metaKey: true })).toBe(false)
    expect(box()).not.toHaveFocus()
  })
})
