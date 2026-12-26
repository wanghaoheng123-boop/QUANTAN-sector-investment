// @vitest-environment jsdom
/**
 * Q-272: the tabs of the stock, sector and Bitcoin pages. Each page had its own copy: the row had
 * no name, an arrow key opened the next tab but left the focus on the old one (on the Bitcoin page
 * it did nothing), and most tabs pointed at a panel that was not on the page.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Suspense, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BtcPage from '@/app/crypto/btc/page'
import SectorPage from '@/app/sector/[slug]/page'
import StockPage from '@/app/stock/[ticker]/page'

vi.mock('@/hooks/useErrorToast', () => ({ useErrorToast: () => ({ toasts: [], showToast: () => {}, dismissToast: () => {} }) }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound') }, useRouter: () => ({ push: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/components/WatchlistButton', () => ({ default: () => null }))
vi.mock('@/components/TickerChart', async (original) => ({ ...await original<object>(), TickerChart: () => <p>the chart</p> }))
const broken = vi.hoisted(() => new Set<string>())
const standIn = vi.hoisted(() => (text: string) => () => { if (broken.has(text)) throw new Error('broken'); return text })
vi.mock('@/components/crypto/BtcChartPanel', () => ({ default: standIn('the chart') }))
vi.mock('@/components/crypto/BtcQuantLab', () => ({ default: standIn('the lab') }))
vi.mock('@/components/stock/QuantLabPanel', () => ({ default: () => <p>the lab</p> }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'nothing here' }, { status: 503 })))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
  vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
  vi.stubGlobal('WebSocket', class { send() {} close() {} })
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => { cleanup(); broken.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const PAGES: [string, ReactNode, string[]][] = [
  ['stock', <StockPage key="stock" params={Promise.resolve({ ticker: 'ZZZ' })} />, ['Chart', 'Quant Lab', 'Options', 'Short Interest', 'News']],
  ['sector', <SectorPage key="sector" params={Promise.resolve({ slug: 'technology' })} />, ['Chart', 'Short Interest', 'News']],
  ['Bitcoin', <BtcPage key="bitcoin" />, ['Chart', 'Quant Lab']],
]

describe.each(PAGES)('the tabs of the %s page', (_, page, names) => {
  const tab = (name: string) => within(screen.getByRole('tablist', { name: 'Page sections' })).getByRole('tab', { name })
  const press = (key: string, keys = {}) => act(async () => { fireEvent.keyDown(document.activeElement!, { key, ...keys }) })
  /** The open tab is the only one that is selected, and it and its panel name each other. */
  const isOpen = (name: string) => {
    expect(names.filter((n) => tab(n).getAttribute('aria-selected') === 'true')).toEqual([name])
    expect(names.filter((n) => tab(n).tabIndex === 0)).toEqual([name])
    const panel = screen.getByRole('tabpanel', { name })
    expect(tab(name).getAttribute('aria-controls')).toBe(panel.id)
    return panel
  }
  beforeEach(async () => {
    await act(async () => { render(<Suspense fallback={null}>{page}</Suspense>) })
    tab(names[0]).focus()
  })

  it('open with the chart, in a panel of its own', () => {
    expect(isOpen('Chart').textContent).toContain('the chart')
  })

  it('open with the arrow keys, and the focus goes along, round the ends', async () => {
    for (const name of [...names.slice(1), names[0]]) {
      await press('ArrowRight')
      expect(document.activeElement).toBe(tab(name))
      isOpen(name)
    }
    await press('ArrowLeft')
    expect(document.activeElement).toBe(tab(names.at(-1)!))
    await press('Home')
    expect(document.activeElement).toBe(tab(names[0]))
    await press('End')
    isOpen(names.at(-1)!)
  })

  it('leave Alt and the left arrow to the browser, where it goes back', async () => {
    await press('ArrowLeft', { altKey: true })
    isOpen('Chart')
  })

  it('open with a click, and point at no panel that is not there', async () => {
    for (const name of names) {
      await act(async () => { fireEvent.click(tab(name)) })
      isOpen(name)
      for (const n of names) { const id = tab(n).getAttribute('aria-controls'); expect(id === null || document.getElementById(id) !== null).toBe(true) }
    }
  })
})

it.each([['Chart', 'the chart', 'Quant Lab', 'the lab'], ['Quant Lab', 'the lab', 'Chart', 'the chart']])('a crash of the %s tab of the Bitcoin page stays in that tab', async (crashed, content, other, itsContent) => {
  broken.add(content)
  await act(async () => { render(<BtcPage />) })
  const open = (name: string) => act(async () => { fireEvent.click(screen.getByRole('tab', { name })) })
  await open(crashed)
  expect(screen.getByRole('tabpanel', { name: crashed }).textContent).toContain('crashed')
  await open(other)
  expect(screen.getByRole('tabpanel', { name: other }).textContent).toBe(itsContent)
})
