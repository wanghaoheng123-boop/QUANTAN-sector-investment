import { expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

// Q-288: production ran Node 24 and CI tested on 20. Vercel and GitHub both read `engines` in package.json.
it('the Node version stands in package.json only, and every job that uses Node takes it from there', () => {
  expect(JSON.parse(readFileSync('package.json', 'utf8')).engines?.node).toMatch(/^\d+\.x$/)
  const jobs = readdirSync('.github/workflows').flatMap((file) =>
    readFileSync(`.github/workflows/${file}`, 'utf8').replace(/^ *#.*\n/gm, '').split(/^jobs:.*\n/m)[1]
      .split(/^(?=  [\w-]+:)/m).map((job) => `${file} ${job.trim()}`))
  const withNode = jobs.filter((job) => /\b(node|npm|npx)\b/.test(job))
  expect(withNode).toHaveLength(13) // Fewer: does this test still see all of them?
  const takesIt = (job: string) => /^ +(- )?uses: actions\/setup-node@/m.test(job) && /^ +node-version-file: 'package.json'$/m.test(job)
  const namesItsOwn = (job: string) => /node-version["']? *:|\bcontainer["']? *:|(?<!setup-)\bnode@/.test(job)
  expect(withNode.filter((job) => !takesIt(job) || namesItsOwn(job))).toEqual([])
})
