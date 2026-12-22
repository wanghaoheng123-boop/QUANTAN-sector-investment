/**
 * Compute the Probability of Backtest Overfitting (PBO, CSCV) of two choices:
 *
 *  1. PRODUCTION RULE (Q-172): choosing the holding period of the shipped rule
 *     among 20, 40 and 60 bars. Top level of the output. The pieces, with their
 *     citations, are in lib/backtest/pboProduction.ts.
 *  2. RESEARCH GRID (Q-085): choosing slope x ATR of the Loop-1 research rule,
 *     which nobody ships. Kept under `researchGrid`, labelled as such.
 *
 * MIGRATION NOTE (Q-172). Until 2026-12 the file held only (2), and the
 * benchmark printed it beside the production rule's statistics. The two numbers
 * rank different things and are not comparable: do not read a change from one
 * to the other as an improvement or a deterioration.
 *
 * Every value is a pure function of the committed price files and NULL_SEED;
 * two runs differ only in `computedAt`. The null re-runs the whole pipeline
 * NULL_DRAWS times and takes a few minutes.
 *
 * Design invariant I5 requires a PBO before any claim of skill. The Q-079 audit
 * found PBO had ZERO implementation, which made I5 unmeetable by construction.
 * `lib/quant/pbo.ts` supplies the algorithm; THIS is its producer, because an
 * algorithm with no producer is the "built and inert" defect this repo has now
 * found in four separate packages.
 *
 * Usage: npm run pbo   ->   scripts/pbo-results.json
 *
 * WHY THIS RESEARCH GRID AND NOT `BacktestConfig`
 * -----------------------------------------------
 * The first version of this script varied `confidenceThreshold` and
 * `stopLossPct` on `backtestInstrument` and produced PBO = 1 with a median logit
 * of exactly 0 — the signature of TIES, not of overfitting. A probe confirmed
 * the cause: those two fields are never read as decisions by the engine
 * (`lib/backtest/core.ts` echoes them at `:239`/`:479` and branches on neither),
 * so all 18 "configurations" returned byte-identical trades. Publishing that 1
 * would have been a fabricated finding.
 *
 * The LIVE search dimensions are `slopeThreshold` and `atrStopMultiplier`, which
 * `simpleBacktestSlice` actually consumes. `generateGrid` already holds the other
 * three ParamGrid fields inert and says so at `lib/optimize/gridSearch.ts:70-83`.
 *
 * PBO must measure the procedure someone actually runs; a grid whose columns are
 * identical measures nothing and returns a comfortable number while doing it.
 */
process.env.QUANTAN_USE_ENHANCED_SIGNAL = '0'

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import type { OhlcvRow } from '../lib/backtest/dataLoader'
import { simpleBacktestSlice } from '../lib/optimize/gridSearch'
import { LOOP1_GRID } from '../lib/optimize/parameterSets'
import { pboFromBlockPerformance, medianOf } from '../lib/quant/pbo'
import {
  PRODUCTION_RULE_FAMILY,
  RESEARCH_GRID_RULE_FAMILY,
  PBO_RESEARCH_GRID_LABEL,
  parsePboReport,
  describePbo,
  comparePboWithNoise,
} from '../lib/quant/pboReport'
import { runInstrumentLabelBenchmark, LABEL_HOLD_DAYS, WARMUP_BARS } from '../lib/backtest/benchmarkLabel'
import {
  PBO_EMBARGO_BARS,
  PBO_HOLD_BARS,
  PBO_PURGE_BARS,
  chooseBlocks,
  coverageOf,
  horizonPbo,
  labelNetReturn,
  labelsByBlock,
  permutationDistribution,
  pboVerdict,
  planBlocks,
  productionBuyBars,
  summariseNull,
} from '../lib/backtest/pboProduction'

const __dirname = dirname(fileURLToPath(import.meta.url))
const dataDir = join(__dirname, 'backtestData')

/** Shuffles behind the production-rule null: Monte Carlo error on a 5% share is about 0.7 points. */
const NULL_DRAWS = 1000
/** Fixed so the output is reproducible. Chosen once, before the first run. */
const NULL_SEED = 172
/** Block counts reported beside the chosen one, so the choice can be seen not to matter (or to matter). */
const SENSITIVITY_BLOCKS = [4, 6, 8, 10] as const

/** Research grid: CSCV blocks. 4 -> C(4,2) = 6 splits. See its `limitations`. */
const BLOCKS = 4
/** `simpleBacktestSlice` returns zeros below this; each block must clear it. */
const MIN_SLICE_ROWS = 252

function loadAllTickers(): Array<{ ticker: string; sector: string; rows: OhlcvRow[] }> {
  if (!existsSync(dataDir)) {
    console.error('No backtestData directory. Run scripts/fetchBacktestData.mjs first.')
    process.exit(1)
  }
  return readdirSync(dataDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const d = JSON.parse(readFileSync(join(dataDir, f), 'utf-8')) as {
        sector?: string
        candles?: OhlcvRow[]
      }
      return {
        ticker: f.replace('.json', '').replace(/-/g, '.'),
        sector: d.sector ?? 'Unknown',
        // The benchmark's own filter, so both score the same bars.
        rows: (d.candles ?? []).filter((c) =>
          [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite)),
      }
    })
    .filter((d) => d.rows.length >= MIN_SLICE_ROWS * BLOCKS)
}

// Only the two dimensions the evaluator consumes. Iterating the inert three
// would inflate the configuration count while producing identical columns —
// which is exactly the artifact that inflated T-0001's declared grid to 1024
// when only 16 configurations were ever really tried (Q-084).
const configs = LOOP1_GRID.slopeThreshold.flatMap((slopeThreshold) =>
  LOOP1_GRID.atrStopMultiplier.map((atrStopMultiplier) => ({
    slopeThreshold,
    atrStopMultiplier,
    buyWScoreThreshold: LOOP1_GRID.buyWScoreThreshold[0],
    sellWScoreThreshold: LOOP1_GRID.sellWScoreThreshold[0],
    confidenceThreshold: LOOP1_GRID.confidenceThreshold[0],
  })),
)

const data = loadAllTickers()
if (data.length === 0) {
  console.error(`FAIL: no instrument has ${MIN_SLICE_ROWS * BLOCKS} rows; cannot form ${BLOCKS} blocks.`)
  process.exit(1)
}
console.log(`Computing PBO: ${configs.length} live configurations x ${data.length} instruments, ${BLOCKS} blocks...`)

/** blockPerf[block][config] = mean Sharpe across instruments on that block. */
const blockPerf: number[][] = Array.from({ length: BLOCKS }, () => new Array(configs.length).fill(0))
const blockCounts: number[][] = Array.from({ length: BLOCKS }, () => new Array(configs.length).fill(0))

for (const { rows } of data) {
  const size = Math.floor(rows.length / BLOCKS)
  for (let b = 0; b < BLOCKS; b++) {
    const lo = b * size
    const hi = b === BLOCKS - 1 ? rows.length : (b + 1) * size
    configs.forEach((cfg, ci) => {
      const r = simpleBacktestSlice(rows, lo, hi, cfg)
      // A slice with no trades carries no information about this configuration;
      // scoring it 0 would reward configurations that simply sat out.
      if (r.trades > 0 && r.sharpe != null && Number.isFinite(r.sharpe)) {
        blockPerf[b][ci] += r.sharpe
        blockCounts[b][ci] += 1
      }
    })
  }
}

let thinCells = 0
for (let b = 0; b < BLOCKS; b++) {
  for (let c = 0; c < configs.length; c++) {
    if (blockCounts[b][c] === 0) thinCells++
    else blockPerf[b][c] /= blockCounts[b][c]
  }
}

const distinctColumns = new Set(
  configs.map((_, c) => blockPerf.map((row) => row[c].toFixed(6)).join('|')),
).size

// FAIL CLOSED on a degenerate grid. This is the check the first version lacked:
// identical columns produce ties, ties produce omega = 0.5, and PBO comes back
// exactly 1 while measuring nothing at all.
if (distinctColumns < 2) {
  console.error(
    `\nFAIL: all ${configs.length} configurations produced identical block performance. ` +
      'PBO on a degenerate grid is a tie artifact, not a measurement. Refusing to publish it.',
  )
  process.exit(1)
}

const result = pboFromBlockPerformance(blockPerf)

const researchGrid = {
  ruleFamily: RESEARCH_GRID_RULE_FAMILY,
  measuresProductionRule: false,
  method: 'CSCV over contiguous price blocks; per-block performance = mean per-instrument Sharpe',
  grid: {
    live: { slopeThreshold: LOOP1_GRID.slopeThreshold, atrStopMultiplier: LOOP1_GRID.atrStopMultiplier },
    inertHeldFixed: ['buyWScoreThreshold', 'sellWScoreThreshold', 'confidenceThreshold'],
    note:
      'Only the two dimensions simpleBacktestSlice consumes are varied. The other three are legacy ' +
      'enhanced-signal parameters the evaluator never reads (lib/optimize/gridSearch.ts:70-83); ' +
      'iterating them inflates the count while producing identical columns. This is the resolution ' +
      'of the 1024-vs-16 discrepancy recorded as UNRESOLVED against T-0001 (Q-084).',
  },
  configurations: result.configurations,
  distinctColumns,
  blocks: result.blocks,
  splits: result.splits,
  instruments: data.length,
  thinCells,
  pbo: Number(result.pbo.toFixed(4)),
  medianLogit: Number(medianOf(result.logits).toFixed(4)),
  limitations:
    `Only ${result.splits} splits (C(${BLOCKS},${BLOCKS / 2})), because simpleBacktestSlice needs ` +
    `>= ${MIN_SLICE_ROWS} rows per block and the pinned window holds ~5 years. This is a COARSE ` +
    'estimate: with 6 splits the resolution of PBO is 1/6, so read it as a direction, not a decimal. ' +
    'BBLZ use S=16 where the sample allows.',
  interpretation:
    'PBO is the probability that a configuration selected as best IN-SAMPLE lands at or below the ' +
    'median OUT-OF-SAMPLE. 0.5 is the no-skill null. This measures the SELECTION PROCEDURE and is ' +
    'not on its own a claim of skill — see CLAUDE.md I5.',
  reference:
    'Bailey, Borwein, Lopez de Prado & Zhu (2017), The Probability of Backtest Overfitting, ' +
    'Journal of Computational Finance 20(4), 39-69.',
}

// ── The production rule (Q-172) ─────────────────────────────────────────────
const panel = data.map(({ ticker, rows }) => ({ ticker, rows }))
const buyBars = panel.map(productionBuyBars)

// Fail closed if these are not the benchmark's trades. At the benchmark's own
// holding period the two lists must match value for value on every instrument.
let parityLabels = 0
data.forEach(({ ticker, sector, rows }, k) => {
  const theirs = runInstrumentLabelBenchmark(ticker, sector, rows, { productionPath: true })?.trades ?? []
  const ours = buyBars[k].filter((i) => labelNetReturn(rows, i, LABEL_HOLD_DAYS) !== null)
  const same = ours.length === theirs.length && ours.every((i, j) =>
    theirs[j].barIndex === i && Object.is(theirs[j].netReturn, labelNetReturn(rows, i, LABEL_HOLD_DAYS)))
  if (!same) {
    console.error(`\nFAIL: ${ticker}: the production-rule labels are not the benchmark's trades.`)
    process.exit(1)
  }
  parityLabels += ours.length
})

const round4 = (x: number) => Number(x.toFixed(4))
const everyBar = panel.map(({ rows }) => rows.map((_, i) => i).slice(WARMUP_BARS))
const plans = SENSITIVITY_BLOCKS.map((s) => planBlocks(panel, s))
/** PBO at each block count; NaN where a block has no BUY label at all (a shuffle can do that). */
const pbosOf = (p: typeof panel, buys: readonly number[][]): number[] =>
  plans.map((plan) => {
    const labels = labelsByBlock(p, buys, plan)
    return labels.some((block) => block[0].length === 0) ? NaN : horizonPbo(labels).pbo
  })

const chosenBlocks = chooseBlocks(panel, buyBars)
const chosen = SENSITIVITY_BLOCKS.findIndex((s) => s === chosenBlocks)
if (chosen < 0) {
  console.error(`\nFAIL: the coverage rule chose ${chosenBlocks} blocks, which is not among ${SENSITIVITY_BLOCKS.join('/')}.`)
  process.exit(1)
}

console.log(`Production rule: ${NULL_DRAWS} shuffles of ${panel.length} instruments; this takes a few minutes...`)
const observed = pbosOf(panel, buyBars)
const alwaysBuy = pbosOf(panel, everyBar)
const nullDraws = permutationDistribution(panel, { draws: NULL_DRAWS, seed: NULL_SEED }, (shuffled) =>
  pbosOf([...shuffled], shuffled.map(productionBuyBars)))

const summaries = SENSITIVITY_BLOCKS.map((_, j) =>
  summariseNull(nullDraws.map((d) => d[j]).filter((x) => !Number.isNaN(x)), observed[j]))
const sensitivity = SENSITIVITY_BLOCKS.map((blocks, j) => {
  const s = summaries[j]
  const coverage = coverageOf(panel, buyBars, plans[j])
  return {
    blocks,
    splits: horizonPbo(labelsByBlock(panel, buyBars, plans[j])).splits,
    keptShareOfPostWarmupBars: coverage.keptShareOfPostWarmupBars,
    buyLabels: coverage.keptBuyLabels,
    pbo: round4(observed[j]),
    alwaysBuyPbo: round4(alwaysBuy[j]),
    null: {
      draws: s.draws,
      drawsWithoutEstimate: nullDraws.length - s.draws,
      mean: round4(s.mean),
      p05: round4(s.p05),
      p95: round4(s.p95),
      shareAtZero: round4(s.shareAtZero),
      shareAtOne: round4(s.shareAtOne),
      shareAtOrBelowObserved: round4(s.shareAtOrBelowObserved),
      shareAtOrAboveObserved: round4(s.shareAtOrAboveObserved),
    },
    lowValueCouldStandOut: s.lowValueCouldStandOut,
    highValueCouldStandOut: s.highValueCouldStandOut,
  }
})
const primary = sensitivity[chosen]
const plan = plans[chosen]
const detail = horizonPbo(labelsByBlock(panel, buyBars, plan))
const windows = Math.floor(plan.axisDays / PBO_PURGE_BARS)

const productionRule = {
  method:
    'CSCV on calendar blocks shared by all instruments; score = per-trade net Sharpe / sqrt(holding period) ' +
    'on the joined labels of each half',
  holdBars: PBO_HOLD_BARS,
  configurations: detail.configurations,
  blocks: detail.blocks,
  splits: detail.splits,
  instruments: panel.length,
  benchmarkParity: { holdBars: LABEL_HOLD_DAYS, labelsMatched: parityLabels },
  lowValueCouldStandOut: primary.lowValueCouldStandOut,
  highValueCouldStandOut: primary.highValueCouldStandOut,
  coverage: { axisDays: plan.axisDays, axisDaysPerBlock: plan.axisDaysPerBlock, ...coverageOf(panel, buyBars, plan) },
  purge: {
    purgeBars: PBO_PURGE_BARS,
    embargoBars: PBO_EMBARGO_BARS,
    rule:
      'a label counts only if its signal bar, entry and 60-bar exit all lie in one block, for all three holding ' +
      'periods; the first 5 bars after a block boundary are dropped. The 200-bar SMA lookback behind a signal ' +
      'is not purged.',
  },
}
const productionEstimate = {
  verdict: pboVerdict(summaries),
  pbo: primary.pbo,
  medianLogit: round4(medianOf(detail.logits)),
  splitsWonInSample: Object.fromEntries(
    PBO_HOLD_BARS.map((h, n) => [`${h} bars`, detail.selected.filter((s) => s === n).length])),
  null: {
    method:
      'the same pipeline (signals, labels, blocks, CSCV) on the same panel with its trading days in random order, ' +
      `seed ${NULL_SEED}`,
    ...primary.null,
  },
  alwaysBuyPbo: primary.alwaysBuyPbo,
  blockSensitivity: sensitivity,
  limitations:
    `A PBO over ${detail.configurations} configurations is a weak statistic: the out-of-sample rank can only be ` +
    `1, 2 or 3, and the middle one counts as overfit, so noise averages about 2/3 and not 1/2. The ${detail.splits} ` +
    `splits reuse ${detail.blocks} blocks, and the ${plan.axisDays} trading days hold only about ${windows} ` +
    'separate 61-bar label windows. The number of blocks has no right value and was chosen on coverage; ' +
    'blockSensitivity shows how far the PBO moves with it. Where highValueCouldStandOut is false, noise alone ' +
    'reaches PBO 1 more than 5% of the time, so not even the highest value could show that the choice was overfit. The other constants of the rule (slope, dip and proximity thresholds) are ' +
    'not varied, because the alternatives tried when they were set were never recorded. The universe is a ' +
    'present-day survivor list.',
  interpretation:
    'How often the holding period that scored best on half of the blocks scored at or below the median on the ' +
    'other half. It is about choosing 20, 40 or 60 bars and is no evidence that the BUY signal works or that any ' +
    'of the three is the right one. Read it against null, not against 0.5, and only with its verdict. ' +
    'alwaysBuyPbo is the same number for buying on every bar. No claim of skill is supported (CLAUDE.md I5).',
  reference:
    'Bailey, Borwein, Lopez de Prado & Zhu (2017), J. Computational Finance 20(4), 39-69 (CSCV); Lopez de Prado ' +
    '(2018), Advances in Financial Machine Learning, ch. 7 (purge, embargo); Lo (2002), Financial Analysts ' +
    'Journal 58(4), 36-52 (sqrt scaling of the Sharpe ratio).',
}

// The rule fixed before the first run: when noise alone reaches PBO 0 in more
// than 5% of shuffles, no low value could stand out, so none is published and
// the file keeps the research grid at the top, labelled as not the production
// rule. It is a weak rule (it ignores the high end and the block count), which
// is why a value that passes it still carries pboVerdict.
const computedAt = new Date().toISOString()
const out = primary.lowValueCouldStandOut
  ? {
      computedAt,
      ruleFamily: PRODUCTION_RULE_FAMILY,
      measuresProductionRule: true,
      ...productionRule,
      ...productionEstimate,
      researchGrid,
    }
  : {
      computedAt,
      ...researchGrid,
      productionRule: { ...productionRule, ruleFamily: PRODUCTION_RULE_FAMILY, null: productionEstimate.null },
    }

const text = JSON.stringify(out, null, 2) + '\n'
const report = parsePboReport(text) // the reader the benchmark uses must accept it
writeFileSync(join(__dirname, 'pbo-results.json'), text, 'utf8')
console.log(`\nPBO ${describePbo(report)}`)
console.log(`  [${comparePboWithNoise(report)}]`)
for (const s of sensitivity) {
  console.log(
    `  ${String(s.blocks).padStart(2)} blocks, ${String(s.splits).padStart(3)} splits, ${s.buyLabels} BUY labels: ` +
      `PBO ${s.pbo} | always-buy ${s.alwaysBuyPbo} | ${s.null.draws} shuffles: mean ${s.null.mean}, ${(s.null.shareAtZero * 100).toFixed(1)}% at 0, ` +
      `${(s.null.shareAtOne * 100).toFixed(1)}% at 1`,
  )
}
console.log(`Research grid (${PBO_RESEARCH_GRID_LABEL}): PBO ${researchGrid.pbo}, ${researchGrid.configurations} configurations, ${researchGrid.splits} splits`)
console.log('Saved to scripts/pbo-results.json')
