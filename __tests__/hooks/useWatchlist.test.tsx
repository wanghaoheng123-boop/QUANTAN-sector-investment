// @vitest-environment jsdom
/** Q-295: every star button kept its own copy of the list and wrote it back whole, so the last star removed all others. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ current: { data: null as null | { user: { email: string } }, status: 'unauthenticated' } }))
vi.mock('next-auth/react', () => ({ useSession: () => session.current }))

import { useWatchlist } from '@/hooks/useWatchlist'

const KEY = 'ag-watchlist-guest'
const store = new Map<string, string>()
/** The storage of the browser, which can refuse to read or to save. */
const refuse = { reading: false, saving: false }
const storage = {
  getItem: (key: string) => { if (refuse.reading) throw new DOMException('no', 'SecurityError'); return store.get(key) ?? null },
  setItem: (key: string, value: string) => { if (refuse.saving) throw new DOMException('full', 'QuotaExceededError'); store.set(key, value) },
}
const saved = (key = KEY) => JSON.parse(store.get(key) ?? '[]')
const button = () => renderHook(() => useWatchlist()).result
/** What another tab does: it changes the saved list, and the browser tells this one. */
const otherTab = (list: string[], tell = true) => {
  store.set(KEY, JSON.stringify(list))
  if (tell) act(() => { window.dispatchEvent(new StorageEvent('storage', { key: KEY })) })
}

beforeEach(() => {
  store.clear()
  Object.assign(refuse, { reading: false, saving: false })
  vi.stubGlobal('localStorage', storage)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  session.current = { data: null, status: 'unauthenticated' }
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('three buttons on one page keep three stars, and each shows the whole list', () => {
  const [bno, gld, slv] = [button(), button(), button()]
  act(() => bno.current.toggle('BNO'))
  act(() => gld.current.toggle('GLD'))
  act(() => slv.current.toggle('SLV'))
  expect(saved()).toEqual(['BNO', 'GLD', 'SLV'])
  for (const b of [bno, gld, slv]) expect(b.current.items).toEqual(['BNO', 'GLD', 'SLV'])
  act(() => bno.current.toggle('GLD'))
  act(() => gld.current.remove('SLV'))
  expect(saved()).toEqual(['BNO'])
  expect(slv.current.has('SLV')).toBe(false)
})

it('a star set in another tab shows here, and stays when this tab adds one', () => {
  const here = button()
  otherTab(['AAPL'])
  expect(here.current.items).toEqual(['AAPL'])
  otherTab(['AAPL', 'KO'], false) // the message of the browser is still on its way
  act(() => here.current.toggle('MSFT'))
  expect(saved()).toEqual(['AAPL', 'KO', 'MSFT'])
  otherTab(['MSFT', 'KO', 'XOM'], false)
  act(() => here.current.remove('KO'))
  expect(saved()).toEqual(['MSFT', 'XOM'])
})

it('two changes in one go are both kept', () => {
  const here = button()
  act(() => { here.current.toggle('AAPL'); here.current.toggle('MSFT') })
  expect(here.current.items).toEqual(['AAPL', 'MSFT'])
})

it('a browser that does not save still keeps the stars until the page is left, for every button', () => {
  refuse.saving = true
  const [one, two] = [button(), button()]
  act(() => one.current.toggle('AAPL'))
  act(() => two.current.toggle('MSFT'))
  expect(one.current.items).toEqual(['AAPL', 'MSFT'])
  refuse.saving = false
  act(() => one.current.toggle('KO')) // it saves again: all three
  expect(saved()).toEqual(['AAPL', 'MSFT', 'KO'])
  otherTab(['XOM'])
  expect(two.current.items).toEqual(['XOM'])
})

it('a browser that refuses to read starts with an empty list and can add to it', () => {
  Object.assign(refuse, { reading: true, saving: true })
  const here = button()
  expect(here.current).toMatchObject({ items: [], hydrated: true })
  expect(console.warn).toHaveBeenCalledTimes(1)
  act(() => here.current.toggle('AAPL'))
  expect(here.current.items).toEqual(['AAPL'])
  Object.assign(refuse, { reading: false, saving: false })
  act(() => here.current.toggle('KO'))
  expect(saved()).toEqual(['AAPL', 'KO'])
})

it('a list nobody can read counts as empty, and the next star replaces it', () => {
  store.set(KEY, '{"broken"')
  const here = button()
  expect(here.current.items).toEqual([])
  act(() => here.current.toggle('AAPL'))
  expect(saved()).toEqual(['AAPL'])
})

it('each account has its own list, and signing in shows that one', () => {
  store.set('ag-watchlist-a@example.com', '["TLT"]')
  const { result, rerender } = renderHook(() => useWatchlist())
  act(() => result.current.toggle('GLD'))
  expect(result.current).toMatchObject({ items: ['GLD'], isGuest: true })
  session.current = { data: { user: { email: 'a@example.com' } }, status: 'authenticated' }
  rerender()
  expect(result.current).toMatchObject({ items: ['TLT'], isGuest: false })
  act(() => result.current.toggle('SPY'))
  expect([saved(), saved('ag-watchlist-a@example.com')]).toEqual([['GLD'], ['TLT', 'SPY']])
})

it('on the server there is no list yet, and the page is told so', () => {
  otherTab(['AAPL'], false)
  const Probe = () => { const w = useWatchlist(); return <i>{`${w.hydrated} ${w.items.length}`}</i> }
  expect(renderToString(<Probe />)).toBe('<i>false 0</i>')
})
