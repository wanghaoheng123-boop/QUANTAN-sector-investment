/**
 * Q-309 — `npm run check` is what CI runs, so that a push does not learn there what it could have known here.
 * Not in it: the benchmark, the Python tests, and any step of CI that is no npm script, which this test cannot see.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts as Record<string, string>
const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
/** Of these, `test:coverage` runs every test and more; the benchmark is for changes of a signal and rewrites its result file. */
const ELSEWHERE = ['test', 'benchmark']

it('every npm script of the CI workflow is in it', () => {
  const inCi = [...new Set([...ci.replace(/^\s*#.*$/gm, '').matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]))]
  expect(inCi).toEqual(expect.arrayContaining(['typecheck', 'lint', 'test', 'build', 'test:width', 'test:coverage', 'verify:data']))
  expect(inCi.filter((name) => !ELSEWHERE.includes(name) && !scripts.check.split(' && ').includes(`npm run ${name}`))).toEqual([])
  expect(ci).toContain('bash scripts/ci/lint-workflows.sh')
  expect(scripts.check).toContain('npm run lint:workflows')
})
