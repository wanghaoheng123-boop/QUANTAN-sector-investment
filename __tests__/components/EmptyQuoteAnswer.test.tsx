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
import { SECTORS } from '@/lib/sectors'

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

// Q-188: one ticker that stops, or has no price, says so. Its last price looked like the others'.
it.each([
  ['heatmap', HeatmapPage, ['XLK', 'XLE'], SECTORS.length],
  ['commodities', CommoditiesPage, COMMODITY_TICKERS.slice(0, 2), COMMODITY_TICKERS.length],
])('%s dates a price that trails the newest one, and names a missing one', async (_name, Page, [fresh, late], total) => {
  const quote = (ticker: string, quoteTime: string) => ({ ticker, price: 100, change: 1, changePct: 4.56, volume: 5, quoteTime })
  quotes = [quote(fresh, '2026-12-23T15:30:00.000Z'), quote(late, '2026-12-23T15:25:01.000Z')]
  render(<Page />)
  expect(screen.queryAllByText('no price received')).toHaveLength(0)
  await act(async () => { await vi.advanceTimersByTimeAsync(10) })
  expect(screen.queryAllByText(/last trade/)).toHaveLength(0)
  expect(screen.getAllByText('no price received')).toHaveLength(total - 2)
  quotes = [quote(fresh, '2026-12-23T15:31:00.000Z'), quote(late, '2026-12-23T15:25:01.000Z')]
  await act(async () => { await vi.advanceTimersByTimeAsync(21_000) })
  expect(screen.getAllByText('last trade Dec 23, 10:25 AM EST')).toHaveLength(1)
  // The time of the poll is ours. When every ticker stops, only this line shows it.
  expect(screen.getByText('Newest trade · Dec 23, 10:31 AM EST')).toBeInTheDocument()
})

// Q-277: on a phone the table ended exactly at the price, so nothing said that the day's change is further right.
it('commodities: names and notes wrap on a phone instead of pushing the change out of sight', async () => {
  quotes = [{ ticker: COMMODITY_TICKERS[0], price: 100, change: 1, changePct: 4.56, volume: 5 }]
  render(<CommoditiesPage />)
  await act(async () => { await vi.advanceTimersByTimeAsync(10) })
  const names = screen.getAllByRole('row').slice(1).map((row) => row.children[1])
  expect(names).toHaveLength(COMMODITY_TICKERS.length)
  for (const cell of names) {
    expect([...cell.classList].filter((c) => /w-/.test(c))).toEqual(['max-w-[6rem]', 'min-[360px]:max-w-[7rem]', 'sm:max-w-[200px]'])
    for (const line of cell.children) expect([...line.classList].filter((c) => c.includes('truncate'))).toEqual(['sm:truncate'])
    expect(cell.lastElementChild!.classList).toContain('line-clamp-2')
  }
  // Nothing before the change may refuse to wrap, and the change itself is never left out.
  const rows = screen.getAllByRole('row')
  const at = [...rows[0].children].findIndex((heading) => heading.textContent === 'Chg %')
  expect(at).toBe(4)
  expect(rows.slice(1).map((row) => row.children[3].textContent).sort()).toEqual(['100.00', ...COMMODITY_TICKERS.slice(1).map(() => '—no price received')])
  for (const row of rows) {
    expect([...row.children[at].classList].filter((c) => c.includes('hidden'))).toEqual([])
    for (const cell of [...row.children].slice(0, at)) expect(cell.outerHTML).not.toContain('nowrap')
  }
  const edges = new Set(screen.getAllByRole('row').flatMap((row) => [...row.children]).map((c) => [...c.classList].filter((n) => n.includes('px-')).join(' ')))
  expect([...edges]).toEqual(['px-1.5 min-[360px]:px-2 sm:px-4'])
})
