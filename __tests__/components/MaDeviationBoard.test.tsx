// @vitest-environment jsdom
/** Q-276 — the bars of the spectrum agree with the marks under them, and all rows of the board share their columns. Prices invented. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MaDeviationPage from '@/app/ma-deviation/page'

const __SYNTHETIC__row = (ticker: string, deviationPct: number) => ({
  ticker, name: `Fund ${ticker}`, color: '#fff', icon: '*', slug: ticker, price: 100 + deviationPct, sma200: 100, sma50: 99, rsi14: 51,
  tradingDays: 300, session: '2026-12-22', regime: { deviationPct, slopePct: 1.5, label: 'Zone', interpretation: '', dipSignalExplained: '' },
})
const DEVIATIONS = { AAA: 10, BBB: -20, CCC: 35, DDD: 0.7, EEE: -48 }

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeEach(async () => {
  const rows = Object.entries(DEVIATIONS).map(([ticker, pct]) => __SYNTHETIC__row(ticker, pct))
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rows, computedAt: '2026-12-23T08:00:00.000Z' }))))
  render(<MaDeviationPage />)
  await screen.findByText('Fund AAA')
})

const spectrum = () => within(screen.getByRole('heading', { name: /Deviation Spectrum/ }).closest('section') as HTMLElement)
const markAt = (text: string) => parseFloat(spectrum().getByText(text).style.left)

it('a bar ends above the mark of its own figure', () => {
  // A bar fills a share of its half, a mark has a place on the whole width.
  const barOf = (figure: string) => spectrum().getByText(figure).parentElement!.nextElementSibling!.querySelector<HTMLElement>('[style]')!
  const endOf = (figure: string, side: 1 | -1) => 50 + side * parseFloat(barOf(figure).style.width) / 2
  expect(endOf('+10.0%', 1)).toBeCloseTo(markAt('+10%'), 5)
  expect(endOf('−20.0%', -1)).toBeCloseTo(markAt('−20%'), 5)
  expect(endOf('+35.0%', 1)).toBeCloseTo(markAt('+35%'), 5)
  expect(barOf('+0.7%').style.width).toBe('2%')
  expect(barOf('+0.7%').className).not.toMatch(/(^| )(p[lrx]?|min-w)-/) // Either would make a short bar longer.
  expect(endOf('−48.0%', -1)).toBeCloseTo(markAt('−35%'), 5) // Further out than the scale: at its end, with its own figure.
})

// Q-307: a sector without figures was sorted as if its deviation and RSI were 999 and its price 0.
it.each([['Dev %', 'EEE BBB DDD AAA CCC'], ['Price', 'EEE BBB DDD AAA CCC'], ['RSI 14', 'AAA BBB CCC DDD EEE']])('sorted by %s, a row without figures is last in both directions', async (heading, upward) => {
  cleanup()
  const rows = [{ ...__SYNTHETIC__row('NON', 1), price: null, rsi14: null, regime: null }, ...Object.entries(DEVIATIONS).map(([ticker, pct], i) => ({ ...__SYNTHETIC__row(ticker, pct), rsi14: 40 + i }))]
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rows, computedAt: '2026-12-23T08:00:00.000Z' }))))
  render(<MaDeviationPage />)
  await screen.findByText('Fund NON')
  const order = () => [...document.querySelectorAll('button.grid')].map((e) => /Fund ([A-Z]{3})/.exec(e.textContent!)![1]).join(' ')
  const click = () => { fireEvent.click(screen.getByRole('button', { name: new RegExp(heading) })); return order() }
  expect([click(), click()].sort()).toEqual([upward, upward.split(' ').reverse().join(' ')].map((o) => `${o} NON`).sort())
})

it('the marks stand in proportion to what they say', () => {
  expect(['−35%', '−20%', '−10%', '0%', '+10%', '+20%', '+35%'].map((text) => Math.round((markAt(text) - 50) * 0.7 * 100) / 100)).toEqual([-35, -20, -10, 0, 10, 20, 35])
})

it('the marks have the same room as the bars, and stand with their middle on their place', () => {
  const bars = spectrum().getByText('+10.0%').parentElement!.parentElement!
  const marks = spectrum().getByText('+10%').parentElement!.parentElement!
  const room = (line: Element) => [line, line.firstElementChild!, line.lastElementChild!].map((e) => [...e.classList].filter((c) => /^(sm:)?(gap|w|hidden|block|shrink)\b/.test(c)).sort().join(' '))
  expect([bars, marks].map((line) => line.children.length)).toEqual([3, 3])
  expect(room(marks)).toEqual(room(bars))
  expect(['−35%', '−20%', '0%', '+20%', '+35%'].map((text) => /-translate-x-\S+/.exec(spectrum().getByText(text).className)?.[0] ?? 'starts there')).toEqual(['starts there', '-translate-x-1/2', '-translate-x-1/2', '-translate-x-1/2', '-translate-x-full'])
})

it('the small bar of a row fills its half at the end of the scale', () => {
  const smallBar = (name: string) => screen.getByText(name).closest('button')!.querySelector<HTMLElement>('[style*="background-color"]')!.style.width
  expect(['Fund CCC', 'Fund EEE', 'Fund AAA'].map((name) => parseFloat(smallBar(name)).toFixed(1))).toEqual(['100.0', '100.0', '28.6'])
})

it('the heading and every row have the same columns', () => {
  const rows = [screen.getByRole('button', { name: /RSI 14/ }).parentElement!, ...document.querySelectorAll('button.grid[aria-expanded]')]
  expect(rows).toHaveLength(1 + Object.keys(DEVIATIONS).length)
  const columns = (e: Element) => [...e.classList].filter((c) => /grid|gap|px-|min-w/.test(c)).sort().join(' ')
  expect(new Set(rows.map(columns)).size).toBe(1)
  // On a phone a row is as wide as its columns, gaps and edges together; narrower, its line would end before its last figure.
  const [, tracks] = / grid-cols-\[(.+?)\]/.exec(` ${columns(rows[0])}`)!
  const sizes = tracks.split('_').map((track) => parseFloat(track.replace('minmax(', '')))
  expect(columns(rows[0])).toMatch(/(^| )gap-1\.5 .*(^| )px-2( |$)/) // 0.375rem between two columns, 0.5rem at each edge
  expect(columns(rows[0])).toContain(` min-w-[${sizes.reduce((sum, size) => sum + size, 0) + (sizes.length - 1) * 0.375 + 2 * 0.5}rem]`)
  expect(columns(rows[0]).split(' ')).toEqual(expect.arrayContaining(['md:grid-cols-[1.5rem_1fr_4.5rem_4.5rem_4rem_4rem_1fr]', 'md:gap-3', 'md:px-5', 'md:min-w-0'])) // As it was before Q-276.
  // The line between two rows is as wide as the row; on the box around it, it ended at the edge of the phone.
  expect(rows.map((e) => /\bborder-[tb]\b/.exec(e.className)?.[0])).toEqual(['border-b', undefined, 'border-t', 'border-t', 'border-t', 'border-t'])
  // A column that a phone leaves out is left out everywhere.
  expect(new Set(rows.map((e) => [...e.children].map((c) => c.classList.contains('hidden')).join())).size).toBe(1)
})

it('the average that a phone leaves out is in the details of the row', () => {
  const row = screen.getByText('Fund AAA').closest('button')!
  expect([...row.children].filter((c) => c.classList.contains('hidden')).map((c) => c.textContent)).toEqual(['$100.00'])
  fireEvent.click(row)
  expect(within(document.getElementById(row.getAttribute('aria-controls')!)!).getByText('200MA').nextElementSibling!.textContent).toBe('$100.00')
})

it('a row without figures does not say that it can be opened', async () => {
  cleanup()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rows: [__SYNTHETIC__row('AAA', 3), { ...__SYNTHETIC__row('BBB', 0), sma200: null, regime: null }], computedAt: '2026-12-23T08:00:00.000Z' }))))
  render(<MaDeviationPage />)
  await screen.findByText('Fund AAA')
  const [full, empty] = ['AAA', 'BBB'].map((t) => screen.getByText(`Fund ${t}`).closest('button')!)
  expect([full.disabled, full.getAttribute('aria-expanded'), full.getAttribute('aria-controls')]).toEqual([false, 'false', null])
  expect([empty.disabled, empty.getAttribute('aria-expanded'), empty.getAttribute('aria-controls')]).toEqual([true, null, null])
  expect([...empty.classList].filter((c) => c.includes('hover'))).toEqual(['enabled:hover:bg-slate-800/30'])
})

it('the rows shown while loading have the columns of the board', () => {
  const heading = screen.getByRole('button', { name: /RSI 14/ }).parentElement!
  cleanup()
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  const { container } = render(<MaDeviationPage />)
  const waiting = [...container.querySelectorAll('.animate-pulse')].filter((e) => e.classList.contains('grid'))
  expect(waiting).toHaveLength(13)
  for (const row of waiting) {
    expect(heading.className.startsWith(row.className.split(' py-')[0])).toBe(true)
    expect([...row.children].map((c) => c.classList.contains('hidden'))).toEqual([...heading.children].map((c) => c.classList.contains('hidden')))
  }
})
