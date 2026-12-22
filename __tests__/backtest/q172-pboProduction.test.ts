/**
 * Q-172 step 2 — the PBO of the PRODUCTION rule at holding periods 20/40/60.
 *
 * What has to be true before the number means anything, each tested here:
 *  1. the columns ARE the production rule: the H=20 column is the canonical
 *     benchmark's trade list, value for value;
 *  2. blocks are cut on the CALENDAR, so one name's in-sample days cannot be
 *     another name's out-of-sample days, and every bar is in exactly one block;
 *  3. no in-sample label window touches an out-of-sample block, shown by a
 *     constructed leak that the unpurged pipeline lets through;
 *  4. every column is scored on the same entries, on a per-bar scale.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadLocalData, type OhlcvRow } from '@/lib/backtest/dataLoader'
import { runInstrumentLabelBenchmark, WARMUP_BARS } from '@/lib/backtest/benchmarkLabel'
import { combinations } from '@/lib/quant/pbo'
import {
  PBO_HOLD_BARS,
  PBO_EMBARGO_BARS,
  PBO_PURGE_BARS,
  pboVerdict,
  chooseBlocks,
  coverageOf,
  horizonPbo,
  labelNetReturn,
  labelsByBlock,
  perBarSharpe,
  permutationDistribution,
  planBlocks,
  productionBuyBars,
  summariseNull,
  type PanelInstrument,
} from '@/lib/backtest/pboProduction'

const prevFlag = process.env.QUANTAN_USE_ENHANCED_SIGNAL
beforeAll(() => { process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0' })
afterAll(() => {
  if (prevFlag === undefined) delete process.env.QUANTAN_USE_ENHANCED_SIGNAL
  else process.env.QUANTAN_USE_ENHANCED_SIGNAL = prevFlag
})

/** Three calendars on purpose: a full equity, one that ends early, and a 7-day market. */
const TICKERS = ['AAPL', 'XOM', 'CAT', 'BTC'] as const
const fixture = (ticker: string): PanelInstrument => {
  const d = loadLocalData(ticker)
  if (!d) throw new Error(`fixture ${ticker} is missing`)
  return { ticker, rows: d.candles }
}
const panel: PanelInstrument[] = TICKERS.map(fixture)
const day = (r: OhlcvRow) => new Date(r.time * 1000).toISOString().slice(0, 10)
const clone = (p: PanelInstrument[]) => p.map((x) => ({ ...x, rows: x.rows.map((r) => ({ ...r })) }))
const BLOCKS = 6

describe('the columns are the production rule', () => {
  it('H = 20 reproduces the canonical benchmark trade list exactly', () => {
    // SLB says BUY on bar 220, the first bar the rule can (the SMA slope needs
    // 221 closes). Without it, a producer that skips early bars looks correct.
    const early = fixture('SLB')
    expect(productionBuyBars(early)[0]).toBeLessThan(WARMUP_BARS + 25)
    for (const { ticker, rows } of [...panel, early]) {
      const bench = runInstrumentLabelBenchmark(ticker, 'n/a', rows, { productionPath: true })
      const ours = productionBuyBars({ ticker, rows })
        .map((barIndex) => ({ barIndex, netReturn: labelNetReturn(rows, barIndex, 20) }))
        .filter((t) => t.netReturn !== null)
      expect(ours).toEqual(bench!.trades.map(({ barIndex, netReturn }) => ({ barIndex, netReturn })))
      expect(ours.length).toBeGreaterThan(0)
    }
  })

  it('compares the three holding periods registered in T-0009', () => {
    expect([...PBO_HOLD_BARS]).toEqual([20, 40, 60])
  })

  it('refuses to run on the research path', () => {
    process.env.QUANTAN_USE_ENHANCED_SIGNAL = '1'
    try {
      expect(() => productionBuyBars(panel[0])).toThrow(/regime-only/)
    } finally {
      process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'
    }
  })

  it('a label whose exit is past the data, or whose price is unusable, is null: never shortened', () => {
    const rows = panel[0].rows
    const n = rows.length
    // The benchmark clamps the exit index to the last bar; at H = 60 that would
    // silently score a shorter holding period under the H = 60 name.
    expect(labelNetReturn(rows, n - 1 - 61, 60)).not.toBeNull()
    expect(labelNetReturn(rows, n - 61, 60)).toBeNull()
    const bad = clone([panel[0]])[0].rows
    bad[321].close = 0
    expect(labelNetReturn(bad, 300, 20)).toBeNull() // exit bar 321
    expect(labelNetReturn(bad, 320, 20)).toBeNull() // entry bar 321
  })
})

describe('blocks are cut on the calendar and cover every bar once', () => {
  const plan = planBlocks(panel, BLOCKS)

  it('every post-warm-up bar is in exactly one block; warm-up bars are in none', () => {
    panel.forEach(({ rows }, k) => {
      expect(plan.blockOfBar[k]).toHaveLength(rows.length)
      plan.blockOfBar[k].forEach((b, i) => {
        if (i < WARMUP_BARS) expect(b).toBe(-1)
        else expect(Number.isInteger(b) && b >= 0 && b < BLOCKS).toBe(true)
      })
    })
  })

  it('one date is one block, whatever the instrument', () => {
    const seen = new Map<string, number>()
    panel.forEach(({ rows }, k) => {
      for (let i = WARMUP_BARS; i < rows.length; i++) {
        const d = day(rows[i])
        const b = plan.blockOfBar[k][i]
        if (seen.has(d)) expect(b).toBe(seen.get(d))
        seen.set(d, b)
      }
    })
    // Reachability: the panel really does mix a 7-day calendar with a 5-day one.
    expect(panel[3].rows.length).toBeGreaterThan(panel[0].rows.length)
  })

  it('blocks run in date order and their trading-day counts differ by at most one', () => {
    panel.forEach((_, k) => {
      const bs = plan.blockOfBar[k].slice(WARMUP_BARS)
      for (let i = 1; i < bs.length; i++) expect(bs[i] - bs[i - 1] === 0 || bs[i] - bs[i - 1] === 1).toBe(true)
    })
    expect(plan.axisDaysPerBlock).toHaveLength(BLOCKS)
    expect(Math.max(...plan.axisDaysPerBlock) - Math.min(...plan.axisDaysPerBlock)).toBeLessThanOrEqual(1)
    expect(plan.axisDaysPerBlock.reduce((a, b) => a + b, 0)).toBe(plan.axisDays)
  })

  it('coverage adds up: kept + purged or embargoed = every post-warm-up bar', () => {
    const buys = panel.map(productionBuyBars)
    const c = coverageOf(panel, buys, plan)
    const postWarmup = panel.reduce((a, { rows }) => a + rows.length - WARMUP_BARS, 0)
    expect(c.postWarmupBars).toBe(postWarmup)
    expect(c.keptBars).toBe(plan.keptBars.flat().filter(Boolean).length)
    expect(c.keptShareOfPostWarmupBars).toBeCloseTo(c.keptBars / postWarmup, 4)
    expect(c.perBlock.reduce((a, b) => a + b.postWarmupBars, 0)).toBe(postWarmup)
    expect(c.perBlock.reduce((a, b) => a + b.keptBuyLabels, 0)).toBe(c.keptBuyLabels)
  })
})

describe('purge and embargo', () => {
  it('covers the longest label window: signal bar, next-bar entry, 60 bars held', () => {
    expect(PBO_PURGE_BARS).toBe(61)
    expect(PBO_EMBARGO_BARS).toBe(5)
  })

  it('in EVERY split, no in-sample label window touches an out-of-sample block', () => {
    const plan = planBlocks(panel, BLOCKS)
    let windows = 0
    for (const inSample of combinations(BLOCKS, BLOCKS / 2)) {
      const isSet = new Set(inSample)
      panel.forEach(({ rows }, k) => {
        rows.forEach((_, i) => {
          if (!plan.keptBars[k][i] || !isSet.has(plan.blockOfBar[k][i])) return
          windows++
          for (let j = i; j <= i + 1 + 60; j++) {
            if (!isSet.has(plan.blockOfBar[k][j])) throw new Error(`${panel[k].ticker} bar ${i} reaches bar ${j}`)
          }
        })
      })
    }
    expect(windows).toBeGreaterThan(1000)
  })

  it('the first signal kept in a block is 5 bars after it starts; the first block has nothing to embargo', () => {
    const plan = planBlocks(panel, BLOCKS)
    panel.forEach((_, k) => {
      for (let b = 0; b < BLOCKS; b++) {
        const first = plan.blockOfBar[k].indexOf(b)
        const firstKept = plan.keptBars[k].findIndex((kept, i) => kept && plan.blockOfBar[k][i] === b)
        expect(firstKept).toBe(first + (b === 0 ? 0 : 5))
      }
    })
  })

  /**
   * The constructed leak. The BUY bars are held fixed and prices are changed
   * ONLY inside block 1. A purged pipeline scores block 0 from block-0 prices
   * alone, so nothing there may move. Without the purge, labels entered late in
   * block 0 exit inside block 1 and carry its prices back.
   */
  const buys = () => panel.map(productionBuyBars)
  function perturbBlock(plan: ReturnType<typeof planBlocks>, target: number): PanelInstrument[] {
    const out = clone(panel)
    out.forEach(({ rows }, k) => rows.forEach((r, i) => {
      if (plan.blockOfBar[k][i] === target) r.close *= 1.5
    }))
    return out
  }
  const blocksMoved = (purgeBars: number, embargoBars: number, target: number) => {
    const plan = planBlocks(panel, BLOCKS, { purgeBars, embargoBars })
    const fixed = buys()
    const before = labelsByBlock(panel, fixed, plan)
    const after = labelsByBlock(perturbBlock(plan, target), fixed, plan)
    return before.map((b, i) => (JSON.stringify(b) === JSON.stringify(after[i]) ? -1 : i)).filter((i) => i >= 0)
  }

  it('POSITIVE CONTROL: without the purge, changing block t prices changes another block', () => {
    const leaks = Array.from({ length: BLOCKS - 1 }, (_, b) => blocksMoved(0, 0, b + 1))
    expect(leaks.some((moved, b) => moved.includes(b))).toBe(true)
  })

  it('with the purge, changing block t prices changes block t and no other', () => {
    for (let t = 0; t < BLOCKS; t++) {
      const moved = blocksMoved(PBO_PURGE_BARS, PBO_EMBARGO_BARS, t)
      expect(moved.filter((b) => b !== t)).toEqual([])
    }
  })
})

describe('the score puts the three holding periods on one scale', () => {
  it('divides the per-trade Sharpe by the square root of the holding period (Lo 2002)', () => {
    const xs = [0.01, 0.03, -0.02, 0.05]
    expect(perBarSharpe(xs, 20) / perBarSharpe(xs, 60)).toBeCloseTo(Math.sqrt(3), 12)
    expect(perBarSharpe(xs, 60)).toBeGreaterThan(0)
  })

  it('every column holds the same entries in every block', () => {
    const labels = labelsByBlock(panel, panel.map(productionBuyBars), planBlocks(panel, BLOCKS))
    expect(labels).toHaveLength(BLOCKS)
    for (const block of labels) {
      expect(block).toHaveLength(PBO_HOLD_BARS.length)
      expect(new Set(block.map((col) => col.length)).size).toBe(1)
    }
  })

  it('identical columns still fail closed', () => {
    const labels = labelsByBlock(panel, panel.map(productionBuyBars), planBlocks(panel, 4))
    const same = labels.map((block) => [block[0], block[0], block[0]])
    expect(() => horizonPbo(same)).toThrow(/identical/)
  })
})

describe('the number of blocks is chosen on coverage, never on the PBO', () => {
  const inst = { ticker: 'AAPL', rows: panel[0].rows }
  const everyBar = [inst.rows.map((_, i) => i).filter((i) => i >= WARMUP_BARS)]

  it('takes the most blocks that keep half of every block and 30 BUY labels in each', () => {
    const s = chooseBlocks([inst], everyBar)!
    const share = (blocks: number) =>
      Math.min(...coverageOf([inst], everyBar, planBlocks([inst], blocks)).perBlock.map((b) => b.keptBars / b.postWarmupBars))
    expect(s % 2).toBe(0)
    expect(share(s)).toBeGreaterThanOrEqual(0.5)
    expect(share(s + 2)).toBeLessThan(0.5)
  })

  it('returns null when some block would be starved of BUY labels', () => {
    expect(chooseBlocks([inst], [[WARMUP_BARS + 10, WARMUP_BARS + 11]])).toBeNull()
  })
})

describe('the shuffled null', () => {
  const small = panel.map((p) => ({ ...p, rows: p.rows.slice(0, 420) }))
  const dailyRatios = (rows: OhlcvRow[]) => rows.slice(1).map((r, i) => r.close / rows[i].close)
  const rounded = (xs: number[]) => xs.map((x) => x.toFixed(9)).sort()

  it('is deterministic in the seed, and the seed matters', () => {
    const stat = (p: readonly PanelInstrument[]) => p[0].rows.at(-2)!.close
    const run = (seed: number) => permutationDistribution(small, { draws: 5, seed }, stat)
    expect(run(1)).toEqual(run(1))
    expect(run(1)).not.toEqual(run(2))
    expect(new Set(run(1)).size).toBe(5)
  })

  it('keeps each name\'s daily returns and dates, and only reorders the returns', () => {
    permutationDistribution(small, { draws: 2, seed: 3 }, (p) => {
      p.forEach(({ rows }, k) => {
        expect(rows.map((r) => r.time)).toEqual(small[k].rows.map((r) => r.time))
        expect(rounded(dailyRatios(rows))).toEqual(rounded(dailyRatios(small[k].rows)))
        expect(rows.map((r) => r.close)).not.toEqual(small[k].rows.map((r) => r.close))
        for (const r of rows) expect(r.high >= r.low && r.close > 0).toBe(true)
      })
      return 0
    })
  })

  it('moves whole days: names that share a calendar keep their same-day pairing', () => {
    const [a, x] = small // AAPL and XOM trade the same dates
    const pairs = (p: readonly PanelInstrument[]) => {
      const [ra, rx] = [dailyRatios(p[0].rows), dailyRatios(p[1].rows)]
      return ra.map((v, i) => `${v.toFixed(9)}|${rx[i].toFixed(9)}`).sort()
    }
    permutationDistribution(small, { draws: 1, seed: 4 }, (p) => {
      expect(pairs(p)).toEqual(pairs([a, x]))
      return 0
    })
  })

  it('a statistic may return several numbers per draw, one row each', () => {
    const rows = permutationDistribution(small, { draws: 3, seed: 6 }, (p) => [p[0].rows[5].close, p[1].rows[5].close])
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.length === 2)).toBe(true)
  })

  it('leaves the input panel untouched', () => {
    const before = JSON.stringify(small)
    permutationDistribution(small, { draws: 2, seed: 5 }, () => 0)
    expect(JSON.stringify(small)).toBe(before)
  })
})

describe('what the null allows to be said', () => {
  it('no low value can stand out when noise reaches PBO 0 more than 5% of the time', () => {
    // 0 is the lowest value there is. If noise lands on it often, no low value
    // the real data could give would be distinguishable from noise. This is the
    // rule that was fixed before the first run.
    const often = [...Array(10).fill(0), ...Array(90).fill(0.6)]
    const rarely = [...Array(2).fill(0), ...Array(98).fill(0.6)]
    expect(summariseNull(often, 0).lowValueCouldStandOut).toBe(false)
    expect(summariseNull(rarely, 0).lowValueCouldStandOut).toBe(true)
  })

  it('no HIGH value can stand out when noise reaches PBO 1 more than 5% of the time', () => {
    // The end that matters for "this choice was overfit". Added after the first
    // run: the pre-stated rule looked at the low end only.
    const often = [...Array(10).fill(1), ...Array(90).fill(0.6)]
    const rarely = [...Array(2).fill(1), ...Array(98).fill(0.6)]
    expect(summariseNull(often, 1).highValueCouldStandOut).toBe(false)
    expect(summariseNull(rarely, 1).highValueCouldStandOut).toBe(true)
  })

  it('is INCONCLUSIVE unless the same tail is reached at EVERY block count', () => {
    const noise = Array.from({ length: 100 }, (_, i) => i / 100)
    const [low, mid, high] = [-1, 0.5, 2].map((x) => summariseNull(noise, x))
    expect(pboVerdict([low, low])).toBe('LOWER THAN NOISE')
    expect(pboVerdict([high, high])).toBe('HIGHER THAN NOISE')
    expect(pboVerdict([low, mid])).toBe('INCONCLUSIVE')
    expect(pboVerdict([low, high])).toBe('INCONCLUSIVE')
    expect(pboVerdict([mid])).toBe('INCONCLUSIVE')
    expect(pboVerdict([])).toBe('INCONCLUSIVE')
  })

  it('reports where the observed value sits, counting the observation itself (Phipson & Smyth 2010)', () => {
    const s = summariseNull([0.1, 0.5, 0.7, 0.9], 0.5)
    expect(s.mean).toBeCloseTo(0.55, 12)
    expect(s.shareAtOrBelowObserved).toBeCloseTo(3 / 5, 12)
    expect(s.shareAtOrAboveObserved).toBeCloseTo(4 / 5, 12)
    expect(s.draws).toBe(4)
  })

  it('refuses an empty null', () => {
    expect(() => summariseNull([], 0.5)).toThrow(/empty/)
  })
})

describe('determinism', () => {
  it('same panel, same labels and same PBO', () => {
    const run = () => {
      const labels = labelsByBlock(panel, panel.map(productionBuyBars), planBlocks(panel, 4))
      return JSON.stringify([labels, horizonPbo(labels)])
    }
    expect(run()).toBe(run())
  })
})
