/**
 * Q-287: the real refresh script and the real data check, run in a folder of their own with
 * an invented vendor and a fixed clock. A fault in one instrument must stay with it.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_STALE_DAYS } from '../../scripts/lib/sessionCoverage.mjs'

/** The same invented prices for every instrument: shares from Monday to Friday, crypto every day but one. */
const VENDOR = `
Date.now = () => Number(process.env.NOW)
const faults = JSON.parse(process.env.FAULTS)
const DAY = 86400000
export default class {
  async chart(symbol) {
    const fault = faults[symbol] ?? faults.all ?? {}
    if (fault.fails) throw new Error(fault.fails)
    const quotes = []
    for (let t = Date.parse('2025-10-01T14:30:00Z'); t <= Date.now(); t += DAY) {
      const date = new Date(t), day = date.toISOString().slice(0, 10)
      if (symbol === 'BTC-USD' ? day === '2026-04-02' : date.getUTCDay() % 6 === 0 && day !== fault.extra) continue
      if (day === fault.without || day > fault.until) continue
      const close = day === fault.zero ? 0 : 100 + Math.sin(t / DAY)
      quotes.push({ date, open: 100, high: 102, low: Math.min(98, close), close, volume: 1000 })
    }
    return { quotes, events: {} }
  }
}`

const dir = mkdtempSync(join(tmpdir(), 'refresh-'))
const data = join(dir, 'scripts/backtestData')
const files = () => Object.fromEntries(readdirSync(data).map((f) => [f.replace('.json', ''), readFileSync(join(data, f), 'utf8')]))
const run = (script: string, env: Record<string, string> = {}) => spawnSync(process.execPath, [join(dir, 'scripts', script)], { encoding: 'utf8', env: { ...process.env, ...env } })
const refresh = (now: string, faults: object = {}) => {
  writeFileSync(join(dir, 'output'), '')
  const { status, stderr } = run('fetchBacktestData.mjs', { NOW: String(Date.parse(now)), FAULTS: JSON.stringify(faults), GITHUB_OUTPUT: join(dir, 'output') })
  return { status, stderr, output: readFileSync(join(dir, 'output'), 'utf8') }
}
const newest = (text: string) => new Date(JSON.parse(text).candles.at(-1).time * 1000).toISOString().slice(0, 10)
const without = (all: Record<string, string>, names: string[]) => Object.entries(all).filter(([name]) => !names.includes(name))

beforeAll(() => {
  cpSync('scripts/lib', join(dir, 'scripts/lib'), { recursive: true })
  for (const f of ['fetchBacktestData.mjs', 'verify-data-integrity.mjs']) cpSync(join('scripts', f), join(dir, 'scripts', f))
  const vendor = join(dir, 'node_modules/yahoo-finance2')
  mkdirSync(vendor, { recursive: true })
  writeFileSync(join(vendor, 'package.json'), '{"type":"module","main":"index.js"}')
  writeFileSync(join(vendor, 'index.js'), VENDOR)
})
afterAll(() => rmSync(dir, { recursive: true }))

/** Started for Sunday the 27th; GitHub is hours late. By then a bar of Saturday counts as finished. */
const LATE_SUNDAY_RUN = '2026-12-28T04:00:00Z'

describe('the weekly refresh', () => {
  it('keeps the old data of the faulty instruments alone, and the data check then passes', () => {
    expect(refresh('2026-12-20T23:00:00Z')).toMatchObject({ status: 0, output: 'quarantined=\n' })
    const before = files()
    expect(Object.keys(before)).toHaveLength(56)

    const held = {
      AAPL: { extra: '2026-12-26' }, CAT: { without: '2026-12-22' }, JPM: { zero: '2026-12-24' }, KO: { fails: 'Failed Yahoo Schema validation' },
      MSFT: { without: '2026-12-23' }, XOM: { until: '2026-12-21' }, 'BTC-USD': { until: '2026-12-21' },
    }
    const names = ['AAPL', 'BTC', 'CAT', 'JPM', 'KO', 'MSFT', 'XOM']
    const { status, stderr, output } = refresh(LATE_SUNDAY_RUN, held)
    expect(status).toBe(2)
    expect(output.trim().replace('quarantined=', '').split(',').sort()).toEqual(names)
    expect(stderr).toMatch(/Quarantined KO::Failed Yahoo Schema validation/)
    expect(stderr).toMatch(/REFUSED to save AAPL: a bar on 2026-12-26, a day on which the other shares have none/)
    expect(stderr).toMatch(/REFUSED to save CAT: no bar on 2026-12-22/)
    expect(stderr).toMatch(/REFUSED to save JPM: the bar of 2026-12-24 has a price of zero/)
    expect(stderr).toMatch(/REFUSED to save MSFT: no bar on 2026-12-23, a session of the other shares/)
    expect(stderr).toMatch(/REFUSED to save XOM: the newest bar, 2026-12-21, is more than 5 days old/)

    const after = files()
    for (const name of names) expect(after[name], name).toBe(before[name])
    expect(new Set(without(after, names).map(([, text]) => newest(text)))).toEqual(new Set(['2026-12-25']))

    const check = run('verify-data-integrity.mjs')
    expect(check.stdout).toContain('56 files')
    expect(check.stdout).toContain('0 hard failure(s), 0 warning(s)')
    expect(check.status).toBe(0)
  })

  it('stores a share whose last bar is less than the limit old: a halt of two days', () => {
    expect(refresh(LATE_SUNDAY_RUN, { XOM: { until: '2026-12-23' } })).toMatchObject({ status: 0 })
    expect(newest(files().XOM)).toBe('2026-12-23')
  })

  it.each([
    ['sends nothing new', { until: '2026-12-25' }],
    ['does not answer', { fails: 'Too Many Requests' }],
  ])('saves nothing and fails when the vendor %s', (_what, all) => {
    const before = files()
    const { status, stderr } = refresh('2027-01-03T23:00:00Z', { all })
    expect(status).toBe(1)
    expect(stderr).toContain('FAIL: 56 of 56 instruments')
    expect(files()).toEqual(before)
  })

  it('saves nothing when more instruments wait than could be saved: too few are left to compare with', () => {
    const before = files()
    const names = Object.keys(before).map((name) => (name === 'BTC' ? 'BTC-USD' : name))
    const failing = (n: number) => Object.fromEntries(names.slice(0, n).map((name) => [name, { fails: 'Too Many Requests' }]))
    const { status, stderr } = refresh('2027-01-03T23:00:00Z', failing(29))
    expect(status).toBe(1)
    expect(stderr).toContain('FAIL: 29 of 56 instruments')
    expect(files()).toEqual(before)
    expect(refresh('2027-01-03T23:00:00Z', failing(28)).status).toBe(2)
    expect(without(files(), Object.keys(before).filter((name) => files()[name] === before[name]))).toHaveLength(28)
  })

  it('the data check fails on a broken file', () => {
    const doc = JSON.parse(files().JPM)
    doc.candles.at(-1).close = 0
    writeFileSync(join(data, 'JPM.json'), JSON.stringify(doc))
    const check = run('verify-data-integrity.mjs')
    expect(check.stderr).toMatch(/FAIL \[JPM\] the bar of \S+ has a price of zero/)
    expect(check.status).toBe(1)
  })

  it('the freshness step of the workflow has the same limit', () => {
    const limits = readFileSync('.github/workflows/refresh-data.yml', 'utf8').match(/MAX_STALE_DAYS: .*/g)
    expect(limits).toEqual([`MAX_STALE_DAYS: '${MAX_STALE_DAYS}'`])
  })
})
