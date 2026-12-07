/**
 * Q-168: the artifact badges' refresh windows are restated client-side
 * (lib/backtest/responseTtl.ts) because a route module cannot be imported into
 * a client component. This reads each route's CACHE_TTL_MS from source and
 * fails if the restatement drifts.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKTEST_RESPONSE_TTL_SEC, LIVE_SIGNALS_RESPONSE_TTL_SEC } from '@/lib/backtest/responseTtl'

const ROOT = join(__dirname, '..', '..')

function routeTtlSec(rel: string): number {
  const src = readFileSync(join(ROOT, rel), 'utf8')
  const m = /const CACHE_TTL_MS\s*=\s*([\d_\s*]+?)\s*(?:\/\/|\n)/.exec(src)
  if (!m) throw new Error(`no CACHE_TTL_MS literal in ${rel}`)
  const ms = m[1].split('*').map((f) => Number(f.trim().replace(/_/g, ''))).reduce((a, b) => a * b, 1)
  return ms / 1000
}

describe('artifact badge TTLs match the routes that serve the artifacts', () => {
  it('/api/backtest', () => {
    expect(routeTtlSec('app/api/backtest/route.ts')).toBe(BACKTEST_RESPONSE_TTL_SEC)
  })
  it('/api/backtest/live', () => {
    expect(routeTtlSec('app/api/backtest/live/route.ts')).toBe(LIVE_SIGNALS_RESPONSE_TTL_SEC)
  })
  it('positive control: the parser reads a product of factors', () => {
    expect(routeTtlSec('app/api/backtest/route.ts')).toBe(3600)
  })
})
