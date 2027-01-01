/**
 * Q-280 — a test file calls lib/quant, lib/backtest and lib/options inside its tests, not beside them.
 * The weekly mutation run tries a mutant of code called beside a test against every test there is:
 * it stopped at its time limit on 2026-12-27.
 */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const found = async (body: string, file = '__tests__/quant/x.test.ts', from = '@/lib/quant/indicators') =>
  (await new ESLint({ cwd: ROOT }).lintText(`import { rsi } from '${from}'\n${body}\n`, { filePath: join(ROOT, file) }))[0].messages
    .filter((m) => m.message.includes('Call this inside the test')).length

it('reports a call in a describe body, in beforeAll and at the top of the file', async () => {
  for (const body of [
    "describe('a', () => { const r = rsi([1]); it('b', () => { expect(r).toBe(1) }) })",
    "describe.each([1])('%s', (n) => { const r = rsi([n]) })",
    "describe.skipIf(false)('a', () => { const r = [1, 2].map((n) => rsi([n])) })",
    "describe('a', function () { const html = render(<string>(rsi([1]))) })",
    'const R = { r: rsi([1]) }',
    "beforeAll(async () => { r = await rsi([1]) })",
    "it.each([rsi([1])])('%s', () => {})",
  ]) expect(await found(body), body).toBe(1)
})

it('leaves a call alone that runs with a test: in it, in beforeEach, in a helper', async () => {
  expect(await found([
    "it('a', () => { expect([1].map((n) => rsi([n]))).toEqual([1]) })",
    "it.each([1])('%s', (n) => { rsi([n]) })",
    "test('a', async () => { await rsi([1]) })",
    'const build = (n: number) => rsi([n])',
    'function make() { return rsi([1]) }',
    "vi.mock('x', () => ({ y: rsi([1]) }))",
    "describe('a', () => { let r: number; beforeEach(() => { r = rsi([1]) }); afterEach(() => { rsi([1]) }) })",
  ].join('\n'))).toBe(0)
})

it('holds for the three mutated folders, by either path, and for tests only', async () => {
  const body = 'const r = rsi([1])'
  for (const from of ['@/lib/backtest/engine', '@/lib/options/gex', '../../lib/quant/indicators']) expect(await found(body, undefined, from), from).toBe(1)
  expect(await found(body, '__tests__/components/a/b.test.tsx')).toBe(1)
  // Reading a fixture and one price rule cost nothing, and a list of tests is made from them.
  for (const from of ['@/lib/backtest/dataLoader', '@/lib/backtest/executionModel', '@/lib/format']) expect(await found(body, undefined, from), from).toBe(0)
  expect(await found(body, 'lib/quant/x.ts')).toBe(0)
})
