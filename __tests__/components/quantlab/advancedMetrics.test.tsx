// @vitest-environment jsdom
/** Q-307 — the hook copies the answer of /api/analytics field by field, so a field it forgets never reaches the page. Invented figures. */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import QuantLabPanel from '@/components/stock/QuantLabPanel'
import { useQuantLabFundamentals } from '@/components/stock/quantlab/hooks/useQuantLabFundamentals'

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('every figure of the answer arrives', async () => {
  const answer = {
    winRate252d: 0.51, betaVsSpyLogReturns: 1.3, betaStandardError: 0.09, correlationVsSpy1y: 0.4,
    payouts: { year: { from: '2026-01-05', to: '2026-10-05', days: 4, ofPrice: 0.02 }, newest: '2026-10-05', yahooYield: null, noQuote: false, noPriceSince: null }, avgVolume3m: 7e6, volumeUnit: 'EUR', note: 'A note.',
  }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ symbol: 'X', ...answer }))))
  const { result } = renderHook(() => useQuantLabFundamentals('X', 'technicals'))
  await waitFor(() => expect(result.current.adv).toEqual(answer))
})

// Q-309: a symbol without bars is no failure, and the route says what it is.
it.each([
  [404, { error: 'No price history found for X' }, 'No price history found for X.'],
  [404, {}, 'Extended analytics failed to load (server error 404).'],
  [502, { error: 'Failed to compute analytics' }, 'Extended analytics failed to load (server error 502).'],
  [429, { error: 'rate_limited' }, 'Extended analytics failed to load (too many requests — try again shortly).'],
])('an answer with the status %i says why: %j', async (status, body, text) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
  const { result } = renderHook(() => useQuantLabFundamentals('X', 'technicals'))
  await waitFor(() => expect(result.current.advError).toBe(text))
})

it('Refresh asks for the analytics again', async () => {
  let status = 502
  const asked = vi.fn(async (_url: string) => new Response(JSON.stringify(status === 200 ? { winRate252d: 0.5 } : {}), { status }))
  vi.stubGlobal('fetch', asked)
  const { result } = renderHook(() => useQuantLabFundamentals('X', 'technicals'))
  await waitFor(() => expect(result.current.advError).not.toBeNull())
  status = 200
  act(() => result.current.refresh())
  await waitFor(() => expect(result.current.adv?.winRate252d).toBe(0.5))
  expect(result.current.advError).toBeNull()
  expect(asked.mock.calls.filter(([url]) => url.startsWith('/api/analytics'))).toHaveLength(2)
  expect(asked.mock.calls.filter(([url]) => url.startsWith('/api/fundamentals'))).toHaveLength(2)
})

it('no old figures beside the error of a Refresh', async () => {
  let status = 200
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ winRate252d: 0.5 }), { status })))
  const { result } = renderHook(() => useQuantLabFundamentals('X', 'technicals'))
  await waitFor(() => expect(result.current.adv?.winRate252d).toBe(0.5))
  status = 502
  act(() => result.current.refresh())
  await waitFor(() => expect(result.current.advError).not.toBeNull())
  expect(result.current.adv).toBeNull()
})

it('the Refresh button does so', async () => {
  const asked = vi.fn(async (_url: string) => new Response('{}', { status: 502 }))
  vi.stubGlobal('fetch', asked)
  const analytics = () => asked.mock.calls.filter(([url]) => url.startsWith('/api/analytics')).length
  render(<QuantLabPanel ticker="X" />)
  fireEvent.click(screen.getByRole('tab', { name: 'Technicals & RS' }))
  await waitFor(() => expect(analytics()).toBe(1))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(analytics()).toBe(2))
})
