import { expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

// Q-288: production ran Node 24 and CI tested on 20. Vercel and GitHub both read `engines` in package.json.
it('the Node version stands in package.json only', () => {
  expect(JSON.parse(readFileSync('package.json', 'utf8')).engines?.node).toMatch(/^\d+\.x$/)
  const setups = readdirSync('.github/workflows').flatMap((f) =>
    readFileSync(`.github/workflows/${f}`, 'utf8').split('uses: actions/setup-node@').slice(1).map((s) => `${f}: ${s.split(/\n *- /)[0]}`))
  expect(setups.length).toBeGreaterThan(10)
  expect(setups.filter((s) => !s.includes("node-version-file: 'package.json'") || s.includes('node-version:'))).toEqual([])
})
