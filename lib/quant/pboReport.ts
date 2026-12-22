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

/** What is known about the shipped rule's own PBO. Change it only with a new registry row. */
export const PRODUCTION_RULE_PBO_STATUS =
  'production rule: none usable. Tried for 20, 40 and 60-bar holds and INCONCLUSIVE (trial T-0012), ' +
  "so I5's PBO requirement is UNMET"

/** The rule `simpleBacktestSlice` trades (lib/optimize/gridSearch.ts). */
export const RESEARCH_GRID_RULE_FAMILY =
  'loop1-simpleBacktestSlice: price 0-20% below SMA200, SMA200 slope > parameter, RSI(14) < 40, ' +
  'EMA50 > EMA200, ATR stop, 20-bar exit (a research rule; the production rule has no RSI gate, ' +
  'no EMA cross and no stop)'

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
})

export type PboReport = z.infer<typeof PboReportSchema>

/** Parse the report text. Throws on anything that is not a PBO report. */
export function parsePboReport(text: string): PboReport {
  return PboReportSchema.parse(JSON.parse(text))
}

/** One line: value, what it measures, sample size, vintage. */
export function describePbo(r: PboReport): string {
  const what = r.measuresProductionRule ? 'production rule' : PBO_RESEARCH_GRID_LABEL
  return (
    `${r.pbo} (${what}) — ${r.configurations} configurations, ${r.splits} splits, ${r.blocks} blocks; ` +
    `computed ${r.computedAt.slice(0, 10)} by npm run pbo`
  )
}
