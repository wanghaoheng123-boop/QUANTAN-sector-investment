// @vitest-environment jsdom
/**
 * Q-185 — an answer that prices no ticker at all is a failed refresh. The pages
 * must keep the last good prices and say so, not show dashes beside a new time.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import HeatmapPage from '@/app/heatmap/page'
import CommoditiesPage from '@/app/commodities/page'
import { COMMODITY_TICKERS } from '@/lib/commodities'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }))

let quotes: unknown[]
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ quotes, unpriced: [] }))))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

it.each([
  ['heatmap', HeatmapPage, 'XLK'],
  ['commodities', CommoditiesPage, COMMODITY_TICKERS[0]],
])('%s keeps its prices and reports the failure', async (_name, Page, ticker) => {
  quotes = [{ ticker, price: 100, change: 1, changePct: 4.56, volume: 5 }]
  render(<Page />)
  await act(async () => { await vi.advanceTimersByTimeAsync(10) })
  expect(screen.getAllByText(/4\.56%/).length).toBeGreaterThan(0)
  quotes = []
  await act(async () => { await vi.advanceTimersByTimeAsync(21_000) })
  expect(screen.getAllByText(/4\.56%/).length).toBeGreaterThan(0)
  expect(document.body.textContent).toMatch(/fail/i)
})
