/**
 * Q-185 — the ESLint ban on direct yahoo-finance2 imports is on for every file
 * except those that really import it. Fails if the rule is removed, mistyped or
 * overridden, if a moved file is still exempt, or if a file imports the library
 * behind an eslint-disable comment.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'
import { stripComments } from './syntheticContainment'

const ROOT = join(__dirname, '../..')

it('only files that import yahoo-finance2 are exempt from the ban, and all of them are listed', async () => {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'app', 'components', 'hooks', 'lib'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter((f) => /\.tsx?$/.test(f))
  const eslint = new ESLint({ cwd: ROOT })
  const exempt: string[] = []
  const importing: string[] = []
  for (const file of files) {
    const rule = (await eslint.calculateConfigForFile(join(ROOT, file)))?.rules?.['no-restricted-imports']
    if (!(rule?.[0] === 2 && JSON.stringify(rule).includes('yahoo-finance2'))) exempt.push(file)
    if (/['"`]yahoo-finance2/.test(stripComments(readFileSync(join(ROOT, file), 'utf8')))) importing.push(file)
  }
  expect(files.length).toBeGreaterThan(200)
  expect(importing).toContain('lib/data/yahooQuotes.ts')
  expect(exempt).toEqual(importing)
})

it('a client without the shared time limit is refused, also in an exempt file (Q-210)', async () => {
  const eslint = new ESLint({ cwd: ROOT })
  const messages = async (args: string, name = 'YahooFinance') => (await eslint.lintText(
    `import ${name} from 'yahoo-finance2'\nexport const y = new ${name}(${args})\n`,
    { filePath: join(ROOT, 'app/api/chart/[ticker]/route.ts') },
  ))[0].messages.filter((m) => m.ruleId === 'no-restricted-syntax').length
  expect([await messages(''), await messages("{ suppressNotices: ['yahooSurvey'] }"), await messages('yahooOptions')]).toEqual([1, 1, 0])
  expect(await messages('', 'YF')).toBe(1) // under another name the rule would not see the client
})
