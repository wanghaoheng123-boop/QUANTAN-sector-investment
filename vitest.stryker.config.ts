/**
 * Q-180 red-team R1 — the test config Stryker runs (stryker.conf.mjs).
 *
 * Identical to vitest.config.ts except for the tests it leaves out and their order (ownTestsFirst.ts).
 *
 * `__tests__/backtest/q180-engineEquality.test.ts`: that test runs the engine
 * twice on every committed fixture (the per-bar reference mode is quadratic),
 * about 7.5 s on a laptop before instrumentation, and it compares two paths
 * that call the same shared indicator functions, so a mutant in one of those
 * moves both sides alike and the test cannot kill it. Mutants in the new
 * once-per-series arrays are killed by q180-causalIndicators (prefix identity
 * on synthetic full-precision series) and q180-signalSeries, which stay in.
 *
 * It also leaves out `__tests__/backtest/q143-portfolioFixtures.test.ts`: 2.4 s alone, over its 60 s
 * limit when instrumented, which fails the whole run before the first mutant. The green weekly run of
 * 2026-12-20 did not have it yet, so leaving it out takes nothing away from that score.
 *
 * And it leaves out every test that asks git for a file list. Stryker works in a copy that git
 * ignores, so the list is empty there and such a test fails before the first mutant.
 *
 * All of them still run in the normal suite and in CI on every PR.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import base from './vitest.config'
import OwnTestsFirst from './scripts/ci/ownTestsFirst'

const asksGit = readdirSync('__tests__', { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.test\.tsx?$/.test(file) && readFileSync(`__tests__/${file}`, 'utf8').includes('ls-files'))
  .map((file) => `__tests__/${file}`)

export default mergeConfig(
  base,
  defineConfig({
    test: {
      sequence: { sequencer: OwnTestsFirst },
      exclude: [
        ...configDefaults.exclude,
        '__tests__/backtest/q180-engineEquality.test.ts',
        '__tests__/backtest/q143-portfolioFixtures.test.ts',
        ...asksGit,
      ],
    },
  }),
)
