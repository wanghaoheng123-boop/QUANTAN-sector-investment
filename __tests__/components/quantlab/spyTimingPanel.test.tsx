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

async function technicals(endsWithNewYork: boolean, analytics: Record<string, unknown>) {
  const fundamentals = buildFundamentalsPayload('X', {}, closes, dates, ohlc, closes, dates, 150, Q, undefined, { running: false, endsWithNewYork })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/analytics/') ? analytics : fundamentals))))
  render(<QuantLabPanel ticker="X" />)
  fireEvent.click(screen.getByText('Technicals & RS'))
  await screen.findByText(/^Win rate/)
}

it('three dashes, and the reason in both boxes', async () => {
  await technicals(false, { winRate252d: 0.5, betaVsSpyLogReturns: null, correlationVsSpy1y: null, note: SPY_DAY_MISMATCH })
  expect(screen.getByText('Beta* (vs SPY logs): —')).toBeInTheDocument()
  expect(screen.getByText('ρ 1y: —')).toBeInTheDocument()
  expect(screen.getByText('ρ (log ret, ~6m): —')).toBeInTheDocument()
  expect(screen.getAllByText(SPY_DAY_MISMATCH)).toHaveLength(2)
})

it('numbers come without the reason, and the pivots name their session', async () => {
  await technicals(true, { winRate252d: 0.5, betaVsSpyLogReturns: 1.25, correlationVsSpy1y: 0.75, note: 'how beta is made' })
  expect(screen.getByText('Beta* (vs SPY logs): 1.25')).toBeInTheDocument()
  expect(screen.getByText('ρ 1y: 0.75')).toBeInTheDocument()
  expect(screen.getByText('ρ (log ret, ~6m): 1.00')).toBeInTheDocument()
  expect(screen.queryByText(SPY_DAY_MISMATCH)).toBeNull()
  expect(screen.getByText(`Classic pivots (session of ${dates.at(-1)})`)).toBeInTheDocument()
})
