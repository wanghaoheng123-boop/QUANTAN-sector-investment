/**
 * Q-143 / EX-5 — the hold-horizon decision record
 * (workspace/optimization-runs/hold-horizon-decision.json).
 *
 * The 2026-07-16 record says H60 beat H20 "on both Sharpe and MAR in 4/4".
 * Its Sharpe was the idle-cash hurdle, which rises with exposure, and H60 held
 * more capital in every segment — so that leg was exposure-confounded. The
 * decision stands on MAR. This pins what the re-run must leave behind:
 *  - the original record, verbatim (a re-run must not erase the decision it
 *    re-examines);
 *  - per segment and hold, BOTH Sharpe constructions, MAR, and the invested
 *    share as position value / equity (not the position count);
 *  - the pre-registered rule evaluated under each construction and on MAR
 *    alone, and whether the re-run flips the shipped decision.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const record = JSON.parse(
  readFileSync(join(__dirname, '../../workspace/optimization-runs/hold-horizon-decision.json'), 'utf8'),
) as Record<string, unknown> & {
  q143ReRun?: {
    segments: { year: string; byHold: Record<string, Record<string, number | null>>; h60BeatsH20Mar: boolean }[]
    segmentsWhereH60Beats: { legacySharpeOrMar: number; excessSharpeOrMar: number; marOnly: number; excessSharpeOnly: number }
    verdictUnderExcessConstruction: string
    flipsTheShippedDecision: boolean
  }
}

describe('hold-horizon decision record', () => {
  it('keeps the 2026-07-16 decision verbatim', () => {
    expect(record.timestamp).toBe('2026-07-16T17:26:14.980Z')
    expect(record.verdict).toBe('ADOPT H=60')
    expect(record.segmentsWhereH60Beats).toBe(4)
    expect((record.segments as unknown[]).length).toBe(4)
  })

  it('carries the Q-143 re-run with both constructions, MAR and the invested share per segment and hold', () => {
    const rr = record.q143ReRun
    expect(rr).toBeDefined()
    expect(rr!.segments.map((s) => s.year)).toEqual(['2023', '2024', '2025', '2026'])
    for (const s of rr!.segments) {
      for (const h of ['H20', 'H60']) {
        const m = s.byHold[h]
        for (const k of ['sharpeLegacyHurdle', 'sharpeExcess', 'comparatorSharpe', 'mar', 'avgGrossExposurePct']) {
          expect(typeof m[k], `${s.year} ${h} ${k}`).toBe('number')
        }
        // position value / equity, in percent — not the open-position count
        expect(m.avgGrossExposurePct!).toBeGreaterThan(0)
        expect(m.avgGrossExposurePct!).toBeLessThanOrEqual(100)
      }
    }
  })

  it('states the rule under each construction and whether the shipped decision flips', () => {
    const rr = record.q143ReRun!
    const c = rr.segmentsWhereH60Beats
    for (const v of [c.legacySharpeOrMar, c.excessSharpeOrMar, c.marOnly, c.excessSharpeOnly]) {
      expect(Number.isInteger(v) && v >= 0 && v <= 4).toBe(true)
    }
    expect(c.marOnly).toBe(rr.segments.filter((s) => s.h60BeatsH20Mar).length)
    expect(rr.flipsTheShippedDecision).toBe(c.excessSharpeOrMar < 3)
    expect(rr.verdictUnderExcessConstruction).toBe(c.excessSharpeOrMar >= 3 ? 'ADOPT H=60' : 'KEEP H=20')
  })
})
