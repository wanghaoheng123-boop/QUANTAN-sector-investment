import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePboReport, describePbo, PBO_RESEARCH_GRID_LABEL, PRODUCTION_RULE_PBO_STATUS, RESEARCH_GRID_RULE_FAMILY } from '@/lib/quant/pboReport'
import { stripComments } from '../architecture/sourceText'

/**
 * Q-172 step 1 — the PBO on file says which rule it measures.
 *
 * `scripts/compute-pbo.ts` scores the Loop-1 slope x ATR research grid
 * (`simpleBacktestSlice`: RSI < 40, EMA50 > EMA200, ATR stop). The benchmark
 * printed that number beside the production rule's statistics with nothing to
 * tell a reader they describe different rules (diagnosis QV-3).
 */

const ROOT = join(__dirname, '../..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const RESEARCH = {
  computedAt: '2026-08-22T08:34:27.490Z',
  pbo: 0.6667,
  splits: 6,
  blocks: 4,
  configurations: 16,
  ruleFamily: 'some research rule',
  measuresProductionRule: false,
}

describe('parsePboReport', () => {
  it('keeps the rule family and the production flag', () => {
    const r = parsePboReport(JSON.stringify(RESEARCH))
    expect(r.ruleFamily).toBe('some research rule')
    expect(r.measuresProductionRule).toBe(false)
  })

  it('reads a report WITHOUT the flag as not measuring the production rule', () => {
    // A file written before Q-172 says nothing about its rule. Silence must not
    // be read as "this is the production rule".
    const { ruleFamily: _r, measuresProductionRule: _m, ...legacy } = RESEARCH
    const r = parsePboReport(JSON.stringify(legacy))
    expect(r.measuresProductionRule).toBe(false)
    expect(r.ruleFamily).toMatch(/not stated/i)
  })

  it('rejects a report whose PBO is not a probability', () => {
    expect(() => parsePboReport(JSON.stringify({ ...RESEARCH, pbo: 1.2 }))).toThrow()
    expect(() => parsePboReport(JSON.stringify({ ...RESEARCH, pbo: null }))).toThrow()
    expect(() => parsePboReport('{}')).toThrow()
  })
})

describe('describePbo', () => {
  it('names a research-grid PBO as NOT the production rule, with its sample size', () => {
    const line = describePbo(parsePboReport(JSON.stringify(RESEARCH)))
    expect(line).toContain('research grid, not the production rule')
    expect(line).toContain('0.6667')
    expect(line).toContain('16 configurations')
    expect(line).toContain('6 splits')
    expect(line).toContain('4 blocks')
    expect(line).toContain('2026-08-22')
  })

  it('drops the research-grid label only for a report that measures the production rule', () => {
    const line = describePbo(parsePboReport(JSON.stringify({ ...RESEARCH, measuresProductionRule: true })))
    expect(line).not.toContain(PBO_RESEARCH_GRID_LABEL)
  })
})

describe('the committed report and the benchmark', () => {
  it('scripts/pbo-results.json states its rule family and whether it is the production rule', () => {
    const raw = JSON.parse(read('scripts/pbo-results.json')) as Record<string, unknown>
    expect(raw.ruleFamily).toBe(RESEARCH_GRID_RULE_FAMILY)
    expect(RESEARCH_GRID_RULE_FAMILY).toMatch(/^loop1-simpleBacktestSlice: .*a research rule/)
    expect(raw.measuresProductionRule).toBe(false)
  })

  it('the benchmark prints and persists the PBO through the labelled reader', () => {
    const src = read('scripts/benchmark-signals.ts')
    expect(src).toMatch(/parsePboReport\(readFileSync\(pboPath/)
    expect(src).toMatch(/describePbo\(pboReport\)/)
    expect(src).toMatch(/ruleFamily: pboReport\.ruleFamily/)
    expect(src).toMatch(/measuresProductionRule: pboReport\.measuresProductionRule/)
  })

  it('the benchmark says the production rule has no usable PBO, on screen and on file', () => {
    // "PBO/CSCV has no implementation" was false since Q-085, but its conclusion
    // still holds for the production rule and must not be lost with it.
    const src = stripComments(read('scripts/benchmark-signals.ts'))
    expect(src).not.toMatch(/PBO\/CSCV has no implementation/)
    expect(src).toMatch(/the PBO on file ranks a research ' \+\s*'grid/)
    expect(src.match(/PRODUCTION_RULE_PBO_STATUS/g)).toHaveLength(3) // import, note, printed block
    expect(PRODUCTION_RULE_PBO_STATUS).toMatch(/production rule: none usable.*T-0012.*I5.*unmet/i)
  })

  it('the status points at a trial that is on file', () => {
    const rows = read('.quantlab/TRIAL_REGISTRY.jsonl').trim().split('\n').map((l) => JSON.parse(l) as { trial_id: string; headline?: { verdict?: string } })
    expect(rows.filter((r) => r.trial_id === 'T-0012').map((r) => r.headline?.verdict)).toEqual(['INCONCLUSIVE'])
  })
})
