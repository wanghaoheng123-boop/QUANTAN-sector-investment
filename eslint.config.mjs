// Q-093 — the lint CLAUDE.md's definition of done has always named and nothing
// ran. Next.js's own recommended sets (core-web-vitals + typescript), so the
// rules are the framework's, not invented here.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FlatCompat } from '@eslint/eslintrc'

const root = dirname(fileURLToPath(import.meta.url))
const compat = new FlatCompat({ baseDirectory: root })

// Q-185: Yahoo rows are read in lib/data/yahooQuotes.ts. These files still call
// yahoo-finance2 themselves. When one moves, delete its line; do not add any.
const YAHOO_NOT_MOVED_YET = [
  'app/api/analytics/[ticker]/route.ts',
  'app/api/briefs/route.ts',
  'app/api/chart/[ticker]/route.ts',
  'app/api/darkpool/[ticker]/route.ts',
  'app/api/fundamentals/[ticker]/route.ts',
  'app/api/ma-deviation/route.ts',
  'app/api/news/[sector]/route.ts',
  'app/api/news/ticker/[ticker]/route.ts',
  'app/api/options/[ticker]/route.ts',
  'app/api/search/route.ts',
  'app/api/sector-rotation/route.ts',
  'lib/briefs/sectorBrief.ts',
  'lib/options/chain.ts',
]
for (const file of YAHOO_NOT_MOVED_YET) {
  if (!/from ['"]yahoo-finance2/.test(readFileSync(join(root, file), 'utf8'))) {
    throw new Error(`${file} no longer imports yahoo-finance2. Delete it from YAHOO_NOT_MOVED_YET in eslint.config.mjs.`)
  }
}
const USE_YAHOO_ENTRY_POINT = 'Yahoo data is unchecked here. Call fetchYahooQuotes from @/lib/data/yahooQuotes, or add a checked reader beside it.'

const config = [
  {
    ignores: [
      '.next/**', 'node_modules/**', 'coverage/**', 'reports/**', '.stryker-tmp/**',
      '.claude/**', '.agents/**', '.codex/**', 'public/**', 'scripts/backtestData/**',
      'next-env.d.ts',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    // Next.js loads next.config.js as CommonJS, and lib/pwa/precache.js is
    // shared with it, so require() is the only option in those two files.
    files: ['next.config.js', 'lib/pwa/precache.js'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // A leading underscore marks a binding as deliberately unused (a positional
    // parameter, or a rest-sibling used to omit a key).
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', {
        argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      }],
    },
  },
  {
    files: ['app/**', 'components/**', 'hooks/**', 'lib/**'],
    // `[ticker]` is a folder name here, not a glob character class.
    ignores: ['lib/data/yahooQuotes.ts', ...YAHOO_NOT_MOVED_YET.map((f) => f.replace(/[[\]]/g, '\\$&'))],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['yahoo-finance2', 'yahoo-finance2/*'], message: USE_YAHOO_ENTRY_POINT }] }],
      'no-restricted-syntax': ['error', { selector: 'ImportExpression[source.value=/^yahoo-finance2/]', message: USE_YAHOO_ENTRY_POINT }],
    },
  },
]

export default config
