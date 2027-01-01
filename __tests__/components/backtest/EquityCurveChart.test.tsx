// @vitest-environment jsdom
/** Q-294: the legend printed the fifth name over the first, and nothing said which year a curve was in. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import EquityCurveChart from '@/components/backtest/EquityCurveChart'
import type { BacktestResult } from '@/lib/backtest/engine'

type Point = { x: number; y: number }
let texts: (Point & { text: string })[]
let lines: { color: string; points: Point[] }[]

/** A canvas 600 px wide that remembers what was written and drawn. */
beforeEach(() => {
  texts = []
  lines = []
  let points: Point[] = []
  const ctx = {
    strokeStyle: '',
    fillText: (text: string, x: number, y: number) => texts.push({ text, x, y }),
    beginPath: () => { points = [] },
    moveTo: (x: number, y: number) => points.push({ x, y }),
    lineTo: (x: number, y: number) => points.push({ x, y }),
    stroke() { lines.push({ color: this.strokeStyle, points }) },
    scale() {}, clearRect() {}, fillRect() {}, setLineDash() {},
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 600, height: 280 } as DOMRect)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const __SYNTHETIC__run = (ticker: string, equityCurve: number[], equityFrom: string | null = '2023-01-02', lastBarDate = '2024-12-31') =>
  ({ ticker, totalReturn: equityCurve[equityCurve.length - 1] / 100_000 - 1, equityCurve, equityFrom, lastBarDate }) as unknown as BacktestResult
const chart = (...instruments: BacktestResult[]) => render(<EquityCurveChart instruments={instruments} initialCapital={100_000} />)
/** The curves, without the grid and the dashed line, which have two points too. */
const curves = () => lines.filter((l) => /^#[0-9a-f]{8}$/.test(l.color)).map((l) => l.points)
/** From the amounts on the left to the margin on the right. */
const WIDTH = [60, 584]
const EIGHT = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH'].map((t, i) => __SYNTHETIC__run(t, [100_000, 104_000, 110_000 + i * 1_000]))

it('names each of eight curves once, as text beside the picture, in the colour of its curve', () => {
  chart(...EIGHT)
  const names = screen.getAllByRole('listitem')
  expect(names.map((n) => n.textContent)).toEqual(EIGHT.map((r, i) => `${r.ticker} +${10 + i}.0%`))
  const swatch = (n: HTMLElement) => (n.querySelector('span') as HTMLElement).style.backgroundColor
  const hex = (c: string) => `rgb(${[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).join(', ')})`
  expect(names.map(swatch)).toEqual(lines.filter((l) => l.color.length === 9).map((l) => hex(l.color)))
  expect(new Set(names.map(swatch)).size).toBe(8)
  expect(screen.getByRole('img').querySelector('li')).toBeNull() // what is inside a picture is not read out
})

it.each([
  ['a range of 21,000 dollars', [100_000, 96_000, 117_000]],
  ['a range of a few hundred dollars', [100_000, 100_050, 100_700]],
  ['a range of a few dollars', [100_000, 100_004, 100_009]],
])('%s: no label on top of another, and no two that read the same', (_name, curve) => {
  chart(__SYNTHETIC__run('AA', curve))
  const amounts = texts.filter((t) => t.text.startsWith('$'))
  expect(amounts.length).toBeGreaterThan(3)
  expect(new Set(amounts.map((t) => t.text)).size).toBe(amounts.length)
  const heights = amounts.map((t) => t.y).sort((a, b) => a - b)
  expect(Math.min(...heights.slice(1).map((y, i) => y - heights[i]))).toBeGreaterThan(10)
  expect(amounts.map((t) => t.text)).toContain(curve[2] > 101_000 ? '$100K' : '$100,000')
})

it('no two labels read the same, whatever the range', () => {
  const twice: number[][] = []
  for (const range of [40, 600, 3000, 5200, 6000, 7500, 9000, 9900, 12_000, 40_000]) {
    for (let part = 0; part <= 1; part += 0.04) {
      const curve = [100_000, 100_000 - range * part, 100_000 + range * (1 - part)]
      texts.length = 0
      chart(__SYNTHETIC__run('AA', curve))
      const amounts = texts.filter((t) => t.text.startsWith('$')).map((t) => t.text)
      if (new Set(amounts).size < Math.max(amounts.length, 4)) twice.push([range, part])
      cleanup()
    }
  }
  expect(twice).toEqual([])
})

it('puts the years where they begin', () => {
  chart(__SYNTHETIC__run('AA', [100_000, 101_000, 104_000], '2022-07-02', '2024-07-01'))
  const years = texts.filter((t) => /^\d{4}$/.test(t.text))
  expect(years.map((t) => t.text)).toEqual(['2023', '2024'])
  const [left, right] = [curves()[0][0].x, curves()[0][2].x]
  // 183 and 548 of 730 days.
  expect((years[0].x - left) / (right - left)).toBeCloseTo(183 / 730, 3)
  expect((years[1].x - left) / (right - left)).toBeCloseTo(548 / 730, 3)
})

it('each curve stands at its own days, and together they fill the width', () => {
  chart(
    __SYNTHETIC__run('AA', [100_000, 101_000, 104_000], '2023-01-01', '2024-01-01'),
    __SYNTHETIC__run('BB', [100_000, 103_000], '2023-07-02', '2024-12-31'),
  )
  const at = (days: number) => expect.closeTo(WIDTH[0] + (days / 730) * (WIDTH[1] - WIDTH[0]), 3)
  expect(curves().map((points) => points.map((p) => p.x))).toEqual([[at(0), at(182.5), at(365)], [at(182), at(730)]])
})

it('without a first day the curves fill the width, and no year is claimed', () => {
  chart(__SYNTHETIC__run('AA', [100_000, 101_000, 104_000], null), __SYNTHETIC__run('BB', [100_000, 103_000]))
  const [a, b] = curves()
  expect([a[0].x, a[2].x, b[0].x, b[1].x]).toEqual([...WIDTH, ...WIDTH])
  expect(texts.filter((t) => /^\d{4}$/.test(t.text))).toEqual([])
})
