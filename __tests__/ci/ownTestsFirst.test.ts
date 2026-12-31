/** Q-280 — the mutation run stops at the first failing test, so the order of the files decides its time, not its score. */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { TestSpecification, Vitest } from 'vitest/node'
import OwnTestsFirst from '@/scripts/ci/ownTestsFirst'
import strykerConfig from '@/vitest.stryker.config'

const ROOT = join(__dirname, '../..')
const FILES = ['backtest/engine', 'quant/q180-causalIndicators', 'quant/riskFreeRate', 'quant/indicators', 'ci/strykerTime']
  .map((f) => ({ moduleId: join(ROOT, `__tests__/${f}.test.ts`) }))
const sort = async (mutated?: string) => {
  const sequencer = new OwnTestsFirst({ config: { related: mutated && [join(ROOT, mutated)] } } as unknown as Vitest)
  return (await sequencer.sort(FILES as TestSpecification[])).map(({ moduleId }) => moduleId.slice(ROOT.length + 11, -8))
}

it("runs the module's own tests first, then its folder's, then the others, small files before large ones", async () => {
  expect(await sort('lib/quant/indicators.ts')).toEqual(['quant/indicators', 'quant/riskFreeRate', 'quant/q180-causalIndicators', 'ci/strykerTime', 'backtest/engine'])
  expect(await sort('lib/backtest/engine.ts')).toEqual(['backtest/engine', 'ci/strykerTime', 'quant/riskFreeRate', 'quant/q180-causalIndicators', 'quant/indicators'])
})

it('returns every file it was given, also when no module is mutated', async () => {
  for (const mutated of [undefined, 'lib/quant/indicators.ts', 'lib/options/gex.ts']) expect((await sort(mutated)).sort()).toEqual(['backtest/engine', 'ci/strykerTime', 'quant/indicators', 'quant/q180-causalIndicators', 'quant/riskFreeRate'])
})

it('is the order the mutation run uses', () => {
  expect(strykerConfig.test?.sequence?.sequencer).toBe(OwnTestsFirst)
})
