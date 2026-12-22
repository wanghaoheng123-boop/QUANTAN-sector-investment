/**
 * Q-172 — reader and one-line description of `scripts/pbo-results.json`, the
 * file `npm run pbo` writes and `npm run benchmark` prints.
 *
 * A PBO (Bailey, Borwein, Lopez de Prado & Zhu 2017) belongs to the set of
 * configurations it ranked. The number on file ranked a research grid while the
 * benchmark printed it beside the production rule's statistics, so the report
 * now carries which rule it measured and the description says so.
 */
import { z } from 'zod'

/** Words the benchmark prints for a PBO that does not measure the shipped rule. */
export const PBO_RESEARCH_GRID_LABEL = 'research grid, not the production rule'

/** The rule `simpleBacktestSlice` trades (lib/optimize/gridSearch.ts). */
export const RESEARCH_GRID_RULE_FAMILY =
  'loop1-simpleBacktestSlice: price 0-20% below SMA200, SMA200 slope > parameter, RSI(14) < 40, ' +
  'EMA50 > EMA200, ATR stop, 20-bar exit (a research rule; the production rule has no RSI gate, ' +
  'no EMA cross and no stop)'

/** The shipped rule, at the three holding periods registered in T-0009. */
export const PRODUCTION_RULE_FAMILY =
  'production regime rule (resolveBacktestSignal, regime-only path) as the benchmark labels it: next-close ' +
  'entry, fixed exit, net of round-trip costs; the configurations are holding periods of 20, 40 and 60 bars'

const PboReportSchema = z.object({
  pbo: z.number().min(0).max(1),
  splits: z.number().int().positive(),
  configurations: z.number().int().positive(),
  blocks: z.number().int().positive(),
  computedAt: z.string().min(10),
  // A file written before Q-172 has neither field. Silence is not a claim to
  // measure the production rule, so the default is the unflattering reading.
  ruleFamily: z.string().min(1).default('rule family not stated in the report'),
  measuresProductionRule: z.boolean().default(false),
  coverage: z.object({ keptShareOfPostWarmupBars: z.number().min(0).max(1) }).optional(),
  // The same pipeline on day-shuffled returns.
  null: z.object({
    draws: z.number().int().positive(),
    mean: z.number().min(0).max(1),
    p05: z.number().min(0).max(1),
    p95: z.number().min(0).max(1),
  }).optional(),
  verdict: z.enum(['INCONCLUSIVE', 'LOWER THAN NOISE', 'HIGHER THAN NOISE']).optional(),
  // The same PBO at other block counts: the choice of blocks has no right value.
  blockSensitivity: z.array(z.object({
    blocks: z.number().int().positive(),
    pbo: z.number().min(0).max(1),
  })).min(1).optional(),
}).superRefine((r, ctx) => {
  // Three configurations of noise average about 2/3, not 1/2, so a
  // production-rule PBO without these cannot be read at all.
  if (!r.measuresProductionRule) return
  for (const field of ['null', 'coverage', 'verdict', 'blockSensitivity'] as const) {
    if (r[field] === undefined) {
      ctx.addIssue({ code: 'custom', path: [field], message: `a production-rule PBO needs ${field}` })
    }
  }
})

export type PboReport = z.infer<typeof PboReportSchema>

/** Parse the report text. Throws on anything that is not a PBO report. */
export function parsePboReport(text: string): PboReport {
  return PboReportSchema.parse(JSON.parse(text))
}

/** One line: value, what it measures, sample size, vintage. */
export function describePbo(r: PboReport): string {
  const size = `${r.configurations} configurations, ${r.splits} splits, ${r.blocks} blocks`
  const vintage = `computed ${r.computedAt.slice(0, 10)} by npm run pbo`
  if (!r.measuresProductionRule || !r.null || !r.coverage || !r.blockSensitivity) {
    return `${r.pbo} (${PBO_RESEARCH_GRID_LABEL}) — ${size}; ${vintage}`
  }
  const pbos = r.blockSensitivity.map((s) => s.pbo)
  const counts = r.blockSensitivity.map((s) => s.blocks)
  return (
    `${r.verdict}: ${r.pbo} (production rule, choosing its holding period; says nothing about the signal) — ${size}, ` +
    `${Math.round(r.coverage.keptShareOfPostWarmupBars * 100)}% of post-warm-up bars after purge and embargo; ` +
    `a weak statistic at ${r.configurations} configurations: noise alone averages ${r.null.mean}, ` +
    `5th to 95th percentile ${r.null.p05} to ${r.null.p95} (${r.null.draws} shuffles); ` +
    `the value is ${Math.min(...pbos)} to ${Math.max(...pbos)} with ${Math.min(...counts)} to ${Math.max(...counts)} blocks; ${vintage}`
  )
}

/** Where the value sits against noise: the recorded verdict for the production rule, else 0.5. */
export function comparePboWithNoise(r: PboReport): string {
  if (!r.measuresProductionRule) {
    // An even number of exchangeable configurations: half the ranks are below the median.
    return r.pbo >= 0.5
      ? 'at or above 0.5, what noise gives for this many configurations'
      : 'below 0.5, what noise gives for this many configurations'
  }
  if (r.verdict === 'LOWER THAN NOISE') return 'lower than 95% of shuffles at every block count; about the holding period only'
  if (r.verdict === 'HIGHER THAN NOISE') return 'higher than 95% of shuffles at every block count: the holding period choice looks overfit'
  return 'not distinguishable from day-shuffled returns: no evidence either way'
}
