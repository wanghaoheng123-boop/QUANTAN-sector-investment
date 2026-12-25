// @vitest-environment jsdom
/** Q-201 — the board names the session its prices are from, and marks a row from another one. Prices invented. */
import { cleanup, render, screen, within } from '@testing-library/react'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MaDeviationPage from '@/app/ma-deviation/page'
import { MA_DEVIATION_TTL_SEC } from '@/lib/api/maDeviationTtl'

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

/** Q-234 — our calculation is seconds old, the prices in it are not. The badge read "Data ~8s ago" on a closed market. */
describe('the age of the board', () => {
  it('is given as the age of our calculation, never as the age of the data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      rows: [__SYNTHETIC__row('AAA', '2026-12-22')], computedAt: new Date(Date.now() - 20_000).toISOString(), _cachedAt: Date.now() - 20_000,
    }))))
    const { container } = render(<MaDeviationPage />)
    await screen.findByText('Fund AAA')
    expect(container.textContent).toMatch(/Computed 2\ds ago/)
    expect(container.textContent).toMatch(new RegExp(`Computed result, 2\\d seconds old; within its ${MA_DEVIATION_TTL_SEC}-second refresh window`))
    expect(container.textContent).not.toMatch(/Data is|Data: /)
  })

  it('so is the age of a stored board, in the words for screen readers too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      rows: [__SYNTHETIC__row('AAA', '2026-12-22')], computedAt: new Date(Date.now() - 20_000).toISOString(), _cached: true, _cachedAt: Date.now() - 20_000,
    }))))
    const { container } = render(<MaDeviationPage />)
    await screen.findByText('Fund AAA')
    expect(container.textContent).toMatch(/Cached · 2\ds/)
    expect(container.textContent).toMatch(/Result served from cache, computed 2\d seconds ago; the data in it can be older/)
    expect(container.textContent).not.toMatch(/data is 2\d seconds old/)
  })

  it('no page passes the time of a calculation as the time of a price', () => {
    const files = execFileSync('git', ['ls-files', 'app', 'components'], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.tsx'))
    const badges = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<DataFreshnessIndicator\b[\s\S]*?\/>/g)].map((m) => ({ f, tag: m[0] })))
    const computed = badges.filter(({ tag }) => /cachedAt|computedAt|fetchedAt/i.test(tag))
    expect(computed.map(({ f }) => f)).toContain('app/ma-deviation/page.tsx')
    for (const { f, tag } of computed) expect(tag, f).toContain('mode="artifact"')
  })
})
