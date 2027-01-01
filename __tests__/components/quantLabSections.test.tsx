// @vitest-environment jsdom
/**
 * Q-270: the sections of both Quant Labs were plain buttons. A screen reader did not say which
 * one is open, and the arrow keys did nothing. They are tabs now, through `components/ui/Tabs`.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import QuantLabPanel from '@/components/stock/QuantLabPanel'
import BtcQuantLab from '@/components/crypto/BtcQuantLab'

const __SYNTHETIC__CANDLES = Array.from({ length: 60 }, (_, i) => ({
  time: 1_700_000_000 + i * 86_400, open: 60_000 + i * 10, high: 60_200 + i * 10, low: 59_800 + i * 10, close: 60_050 + i * 10, volume: 1_000,
}))

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal('fetch', async () => Response.json({ error: 'not here' }, { status: 503 }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const labs = [
  ['of a stock', () => <QuantLabPanel ticker="TEST" />, 'Quant Lab sections', ['Summary', 'Technicals & RS', 'Financials', 'Valuation', 'LLM Agents', 'Investing frameworks'], 'LLM Agents', /API key/i, ['p-4', 'focus-visible:-outline-offset-2']],
  ['of Bitcoin', () => <BtcQuantLab candles={__SYNTHETIC__CANDLES} />, 'Derivatives metrics', ['Funding & OI', 'Liquidations', 'Analysis'], 'Analysis', /Trend/, ['mt-4']],
] as const

it.each(labs)('the Quant Lab %s names its sections and says which one is open', async (_, lab, name, sections, other, shown, look) => {
  render(lab())
  const list = await screen.findByRole('tablist', { name })
  const tabs = within(list).getAllByRole('tab')
  expect(tabs.map((t) => t.textContent)).toEqual(sections)
  expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(sections.map((__, i) => String(i === 0)))
  expect(screen.getByRole('tabpanel', { name: sections[0] })).not.toHaveTextContent(shown)

  fireEvent.click(within(list).getByRole('tab', { name: other }))
  expect(within(list).getByRole('tab', { selected: true })).toHaveTextContent(other)
  expect(screen.getByRole('tabpanel', { name: other })).toHaveTextContent(shown)
  // The distance to the list; and the card of a stock cuts off a focus ring that is drawn outside.
  expect(screen.getByRole('tabpanel', { name: other })).toHaveClass(...look)
})

it.each(labs)('the arrow keys move through the sections %s', async (_, lab, name, sections) => {
  render(lab())
  const list = await screen.findByRole('tablist', { name })
  fireEvent.keyDown(within(list).getByRole('tab', { selected: true }), { key: 'ArrowRight' })
  expect(within(list).getByRole('tab', { selected: true })).toHaveTextContent(sections[1])
  expect(document.activeElement).toHaveTextContent(sections[1])
  expect(within(list).getAllByRole('tab').filter((t) => t.tabIndex === 0)).toHaveLength(1)
})
