/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  packageManager: 'npm',
  testRunner: 'vitest',
  // Q-180 red-team R1: Stryker runs vitest.stryker.config.ts, which leaves out
  // the quadratic, mutation-blind q180-engineEquality test.
  vitest: { configFile: 'vitest.stryker.config.ts' },
  // Q-180 red-team R1/R5: the initial (dry) run had no explicit limit, so it
  // inherited Stryker's 5-minute default. The quant-indicators shard's dry run
  // took 4m24s-4m55s on the last four weekly runs (2026-11-29..2026-12-20) —
  // 5 s from failing before any Q-180 test was added. 15 minutes gives room for
  // runner variance; the 6-hour job limit still bounds the whole shard.
  dryRunTimeoutMinutes: 15,
  mutate: [
    'lib/quant/**/*.ts',
    'lib/backtest/**/*.ts',
    'lib/options/**/*.ts',
  ],
  thresholds: { high: 80, low: 70, break: 70 },
  reporters: ['html', 'clear-text', 'progress'],
}

export default config
