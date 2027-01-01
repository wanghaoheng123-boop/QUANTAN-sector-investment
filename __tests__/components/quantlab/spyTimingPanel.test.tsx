// @vitest-environment jsdom
/**
 * Q-203 — what the reader of the Technicals tab sees when a stock has no beta to SPY,
 * from the two answers to the printed text. Every price is invented.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { buildFundamentalsPayload } from '@/lib/quant/buildFundamentalsPayload'
import { SPY_DAY_MISMATCH } from '@/lib/quant/relativeStrength'
import QuantLabPanel from '@/components/stock/QuantLabPanel'

const closes = Array.from({ length: 320 }, (_, i) => 100 + i + Math.sin(i) * 3)
const dates = closes.map((_, i) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
const ohlc = closes.map((c) => ({ open: c, high: c + 1, low: c - 1, close: c }))
const Q = { wacc: 0.09, terminalGrowth: 0.025, gBear: 0.02, gBase: 0.06, gBull: 0.1 }

afterEach(() => { vi.unstubAllGlobals() })

async function technicals(endsWithNewYork: boolean, analytics: Record<string, unknown>, bars = ohlc, currency = 'USD') {
  const fundamentals = buildFundamentalsPayload('X', {}, closes, dates, bars, closes, dates, 150, Q, currency, { running: false, endsWithNewYork })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/analytics/') ? analytics : fundamentals))))
  render(<QuantLabPanel ticker="X" />)
  fireEvent.click(screen.getByText('Technicals & RS'))
  await screen.findByText(/^Up days/)
}

it('three dashes, and the reason in both boxes', async () => {
  await technicals(false, { winRate252d: 0.5, betaVsSpyLogReturns: null, correlationVsSpy1y: null, note: SPY_DAY_MISMATCH })
  expect(screen.getByText('Beta* (vs SPY logs): —')).toBeInTheDocument()
  expect(screen.getByText('ρ 1y: —')).toBeInTheDocument()
  expect(screen.getByText('ρ (log ret, ~6m): —')).toBeInTheDocument()
  expect(screen.getAllByText(SPY_DAY_MISMATCH)).toHaveLength(2)
})

it('a beta that adds the day before shows its standard error (Q-205)', async () => {
  await technicals(false, { winRate252d: 0.5, betaVsSpyLogReturns: 1.204, betaStandardError: 0.147, correlationVsSpy1y: null, note: 'how beta is made' })
  expect(screen.getByText('Beta* (vs SPY logs): 1.20 ± 0.15')).toBeInTheDocument()
})

it('numbers come without the reason, and the pivots name their session', async () => {
  await technicals(true, { winRate252d: 0.5, betaVsSpyLogReturns: 1.25, correlationVsSpy1y: 0.75, note: 'how beta is made' })
  expect(screen.getByText('Beta* (vs SPY logs): 1.25')).toBeInTheDocument()
  expect(screen.getByText('ρ 1y: 0.75')).toBeInTheDocument()
  expect(screen.getByText('ρ (log ret, ~6m): 1.00')).toBeInTheDocument()
  expect(screen.queryByText(SPY_DAY_MISMATCH)).toBeNull()
  expect(screen.getByText(`Classic pivots (session of ${dates.at(-1)})`)).toBeInTheDocument()
  // High and low are one above and one below the close, so every level is a whole number away from it.
  const level = (n: number) => `$${(closes.at(-1)! + n).toFixed(2)}`
  const names = ['P', 'R1', 'S1', 'R2', 'S2', 'R3/S3']
  const terms = names.map((label) => screen.getByText(label, { selector: 'dt' }))
  expect(terms.map((term) => term.nextElementSibling?.textContent)).toEqual([level(0), level(1), level(-1), level(2), level(-2), `${level(3)} / ${level(-3)}`])
  // Q-278: on a phone the last two levels were out of sight. Two pairs in a row there, three from 1024 px.
  for (const term of terms) expect([...term.nextElementSibling!.classList]).toEqual(['text-right']) // Not cut to fit.
  const pairs = terms.map((term) => term.parentElement!)
  expect([...pairs[0].parentElement!.children]).toEqual(pairs)
  expect([...pairs[0].parentElement!.classList]).toEqual(expect.arrayContaining(['grid', 'grid-cols-2', 'lg:grid-cols-3']))
  expect(pairs.filter((pair) => pair.classList.contains('col-span-2') && pair.classList.contains('lg:col-span-1')).map((pair) => pair.firstChild!.textContent)).toEqual(['P', 'R3/S3'])
})

it('a share in another currency than SPY says so under the figures (Q-208)', async () => {
  await technicals(true, { winRate252d: 0.5 }, ohlc, 'CAD')
  expect(screen.getByText(/^Quoted in CAD, SPY in US dollars/)).toBeInTheDocument()
})

it('a session without a price range shows the reason in place of seven equal levels', async () => {
  await technicals(true, { winRate252d: 0.5 }, closes.map((c) => ({ open: c, high: c, low: c, close: c })))
  expect(screen.queryByText(/^Classic pivots/)).toBeNull()
  expect(screen.getByText(new RegExp(`^No pivots: .*${dates.at(-1)}`))).toBeInTheDocument()
})
