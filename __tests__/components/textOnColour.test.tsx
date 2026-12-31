// @vitest-environment jsdom
/** Q-283: text on a coloured button or tile can be read: 4.5 to 1 (WCAG 2.2, 1.4.3). `npm run test:width` sees only the colours of one moment. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import colors from 'tailwindcss/colors'
import { afterEach, expect, it, vi } from 'vitest'
import HeatmapPage from '@/app/heatmap/page'
import HomePage from '@/app/page'
import IndicatorPanel from '@/components/IndicatorPanel'
import { CHART_EMA_PERIODS } from '@/lib/chartEma'
import { SECTORS } from '@/lib/sectors'

// The page asks again when this object changes.
const { toast } = vi.hoisted(() => ({ toast: { toasts: [], showToast: () => {}, dismissToast: () => {} } }))
vi.mock('@/hooks/useErrorToast', () => ({ useErrorToast: () => toast }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function luminance(className: string, kind: 'bg' | 'text' | 'from' | 'to') {
  const names = className.split(' ').filter((c) => new RegExp(`^${kind}-(white|[a-z]+-\\d+)$`).test(c))
  expect(names, className).toHaveLength(1)
  const [name, shade] = names[0].slice(kind.length + 1).split('-')
  const hex = shade ? (colors as unknown as Record<string, Record<string, string>>)[name][shade] : '#ffffff'
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (text: string, ground: string, kind: 'bg' | 'from' | 'to' = 'bg') => {
  expect(`${text} ${ground}`).not.toMatch(/(^|\s)opacity-/)
  const [light, dark] = [luminance(text, 'text'), luminance(ground, kind)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

it.each(CHART_EMA_PERIODS)('the pressed button of EMA %i', (period) => {
  const vis = Object.fromEntries(CHART_EMA_PERIODS.map((p) => [`ema${p}`, true]))
  render(<IndicatorPanel vis={vis as never} onToggle={() => {}} />)
  const { className } = screen.getByRole('button', { name: `EMA ${period}`, pressed: true })
  expect(contrast(className, className)).toBeGreaterThanOrEqual(4.5)
})

it('a button of the averages keeps its name when it is pressed, and says that it is', () => {
  const onToggle = vi.fn()
  const { rerender } = render(<IndicatorPanel vis={{} as never} onToggle={onToggle} />)
  fireEvent.click(screen.getByRole('button', { name: 'EMA 20', pressed: false }))
  expect(onToggle).toHaveBeenCalledWith('ema20')
  rerender(<IndicatorPanel vis={{ ema20: true } as never} onToggle={onToggle} />)
  expect(screen.getByRole('button', { name: 'EMA 20', pressed: true })).toHaveTextContent('20')
})

it('every tile of the heatmap, whatever the change', async () => {
  const changes = [9, 2, 1.5, 1, 0.5, 0, -0.5, -1, -1.5, -2, -9]
  const quotes = SECTORS.map((s, i) => ({ ticker: s.etf, price: 100, change: 1, changePct: changes[i % changes.length], quoteTime: null }))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ quotes })))
  const { container } = render(<HeatmapPage />)
  await waitFor(() => expect(container.textContent).toContain('+9.00%'))
  const tiles = [...container.querySelectorAll('a > div')]
  expect(new Set(tiles.map((t) => /bg-(?:red|green)-\d+/.exec(t.className)?.[0])).size).toBe(6)
  for (const [i, tile] of tiles.entries()) {
    const texts = [...tile.querySelectorAll('*')].filter((e) => !e.children.length && e.textContent && e.textContent !== SECTORS[i].icon)
    expect(texts.length).toBeGreaterThanOrEqual(3)
    for (const text of texts) expect(contrast(text.className, tile.className), `${text.className} on ${tile.className}`).toBeGreaterThanOrEqual(4.5)
  }
})

it('the figures on the bar of the home page, at both ends of each part', async () => {
  const quotes = SECTORS.map((s, i) => ({ ticker: s.etf, price: 100, change: 1, changePct: [2, 0, -2][i % 3], quoteTime: null }))
  vi.stubGlobal('EventSource', class { addEventListener() {} removeEventListener() {} close() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(String(url).startsWith('/api/prices') ? { quotes } : { briefs: [] })))
  const { container } = render(<HomePage />)
  const figures = await waitFor(() => {
    const found = [...container.querySelectorAll('[class*="from-"] > span:only-child')].filter((e) => /^\d+$/.test(e.textContent ?? ''))
    expect(found).toHaveLength(3)
    return found
  })
  for (const { className, parentElement } of figures) {
    for (const end of ['from', 'to'] as const) expect(contrast(className, parentElement!.className, end), `${className} on ${parentElement!.className}`).toBeGreaterThanOrEqual(4.5)
  }
})
