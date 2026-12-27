/** Q-279 — what a check downloads and runs is named by its commit. A branch can hold another program tomorrow. */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('no script or workflow runs a file from the branch of another project', () => {
  const files = execFileSync('git', ['ls-files', '.github', 'scripts/*.sh', 'scripts/*.mjs', 'scripts/*.ts', '*.sh'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const addresses = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8')
    // `github.com/…/raw/…` leads to the same file.
    return [...text.matchAll(/https:\/\/(?:raw\.githubusercontent\.com\/[^/\s]+\/[^/\s]+|github\.com\/[^/\s]+\/[^/\s]+\/raw)\/([^/\s]+)\S*/g)].map(([address, version]) => {
      const name = /^\$\{?(\w+)\}?$/.exec(version)?.[1]
      return { address, version: name ? new RegExp(`^${name}="([^"]*)"$`, 'm').exec(text)?.[1] : version }
    })
  })
  expect(addresses.map((a) => a.address).join()).toContain('rhysd/actionlint')
  expect(addresses.filter((a) => !/^[0-9a-f]{40}$/.test(a.version ?? ''))).toEqual([])
})
