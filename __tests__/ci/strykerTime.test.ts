/**
 * Q-280 — a part of the weekly mutation run went from 147 minutes to its 330-minute limit in a week, and its
 * score was lost. A part that takes more than half the limit now fails after its score, while there is time.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const workflow = readFileSync(join(__dirname, '../../.github/workflows/stryker-weekly.yml'), 'utf8')
const limit = Number(workflow.match(/timeout-minutes: (\d+)/)![1])
const script = workflow.match(/^( +)run: \|\n((?:\1 {2}.*\n|\n)+)/m)?.[2] ?? ''

/** GitHub runs a step with `bash -e`. `stryker` stands in for the real run. */
const run = (minutes: number, stryker: string) => {
  const { status, stdout } = spawnSync('bash', ['-ec', `npx() { ${stryker}; }\n${script.replace(/\$\{\{.*?\}\}/g, 'x')}`], { encoding: 'utf8', env: { ...process.env, SECONDS: String(minutes * 60) } })
  return { status, stdout }
}

it('a part under half its limit passes, and says how long it took', () => {
  expect(run(limit / 2 - 1, 'echo "npx $*"')).toEqual({ status: 0, stdout: `npx stryker run --mutate x\nStryker took ${limit / 2 - 1} of ${limit} minutes.\n` })
})

it('a part over half its limit fails, after Stryker has written its score', () => {
  const { status, stdout } = run(limit / 2 + 1, 'echo score')
  expect(status).toBe(1)
  expect(stdout).toMatch(/^score\nStryker took 166 of 330 minutes\.\n::error::/)
})

it('a score under the floor still fails, however fast', () => {
  expect(run(1, 'return 1').status).toBe(1)
})
