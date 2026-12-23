// @vitest-environment jsdom
/** Q-201 — the board names the session its prices are from, and marks a row from another one. Prices invented. */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import MaDeviationPage from '@/app/ma-deviation/page'

const __SYNTHETIC__row = (ticker: string, session: string | undefined) => ({
  ticker, name: `Fund ${ticker}`, color: '#fff', icon: '*', slug: ticker, price: session ? 101 : null, sma200: null, sma50: null, rsi14: null,
  tradingDays: 300, session, regime: null, ...(session ? {} : { error: 'fetch_failed' }),
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function show(rows: unknown[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rows, computedAt: '2026-12-23T08:00:00.000Z' }))))
  render(<MaDeviationPage />)
  await screen.findByText('Fund AAA')
}
const rowOf = (name: string) => within(screen.getByText(name).closest('button') as HTMLElement)

it('names the newest session once and dates only the row that is behind', async () => {
  await show([__SYNTHETIC__row('AAA', '2026-12-22'), __SYNTHETIC__row('BBB', '2026-12-21'), __SYNTHETIC__row('CCC', undefined)])
  expect(screen.getByText('Session: 2026-12-22')).toBeTruthy()
  expect(rowOf('Fund BBB').getByText('of 2026-12-21')).toBeTruthy()
  for (const name of ['Fund AAA', 'Fund CCC']) expect(rowOf(name).queryByText(/^of /)).toBeNull()
})

it('says nothing about a session when no row has one', async () => {
  await show([__SYNTHETIC__row('AAA', undefined)])
  expect(screen.queryByText(/^Session:/)).toBeNull()
})
