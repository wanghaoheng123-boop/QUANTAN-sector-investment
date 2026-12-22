/**
 * Q-180 red-team R1 — the test config Stryker runs (stryker.conf.mjs).
 *
 * Identical to vitest.config.ts except that it leaves out
 * `__tests__/backtest/q180-engineEquality.test.ts`. That test runs the engine
 * twice on every committed fixture (the per-bar reference mode is quadratic),
 * about 7.5 s on a laptop before instrumentation, and it compares two paths
 * that call the same shared indicator functions, so a mutant in one of those
 * moves both sides alike and the test cannot kill it. Mutants in the new
 * once-per-series arrays are killed by q180-causalIndicators (prefix identity
 * on synthetic full-precision series) and q180-signalSeries, which stay in.
 *
 * The equality test still runs in the normal suite and in CI on every PR.
 */
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import base from './vitest.config'

export default mergeConfig(
  base,
  defineConfig({
    test: {
      exclude: [...configDefaults.exclude, '__tests__/backtest/q180-engineEquality.test.ts'],
    },
  }),
)
