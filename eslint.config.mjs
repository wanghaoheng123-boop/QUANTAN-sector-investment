// Q-093 — the lint CLAUDE.md's definition of done has always named and nothing
// ran. Next.js's own recommended sets (core-web-vitals + typescript), so the
// rules are the framework's, not invented here.
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FlatCompat } from '@eslint/eslintrc'

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) })

// Q-185: Yahoo rows are read in lib/data/yahooQuotes.ts. These files still call
// yahoo-finance2 themselves. When one moves, delete its line; do not add any.
// __tests__/architecture/yahoo-entry-point.test.ts keeps this list exact.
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
const USE_YAHOO_ENTRY_POINT = 'Yahoo data is unchecked here. Call fetchYahooQuotes from @/lib/data/yahooQuotes, or add a checked reader in that file.'

// Q-210: a client without these options has no time limit, and four silent requests then block all others.
const YAHOO_CLIENT_NEEDS_LIMIT = {
  // The import counts too: under another name the client would not be seen.
  selector: "NewExpression[callee.name='YahooFinance']:not([arguments.0.name='yahooOptions']), ImportDeclaration[source.value='yahoo-finance2'] > :matches(ImportDefaultSpecifier[local.name!='YahooFinance'], ImportSpecifier, ImportNamespaceSpecifier)",
  message: 'Build Yahoo clients as new YahooFinance(yahooOptions), with yahooOptions from @/lib/data/yahooOptions: it ends requests that Yahoo never answers.',
}

// Q-226: a sign written beside a number prints "+-0.00", "-0.00" and a hyphen for a minus.
const SIGN_HAS_ONE_HOME = {
  selector: [
    'ConditionalExpression:matches([consequent.value=/^[+−-]$/], [alternate.value=/^[+−-]$/])',
    'LogicalExpression[right.value=/^[+−-]$/]',
    // At the start, after a space or bracket, before a currency sign (Q-239). `${year}-${month}` is a join.
    'TemplateLiteral > TemplateElement.quasis:first-child[tail=false][value.raw=/^[+−-]\\$?$/]',
    'TemplateElement[tail=false][value.raw=/[\\s(][+−-]\\$?$/]',
    'BinaryExpression[operator="+"] > Literal.left[value=/^[+−-]\\$?$/]',
    'BinaryExpression[operator="+"] > Literal[value=/[\\s(][+−-]\\$?$/]',
    'JSXText[value=/(^|[\\s(])[+−-]\\$?$/]',
  ].join(', '),
  message: 'Use formatSignedPercent (0.05), formatSignedPoints (5), formatSignedNumber or formatSignedCurrency from @/lib/format: they own the sign, also of zero.',
}

// Q-260: a price in whole dollars reads as equal to, or beyond, a price it is not.
const PRICE_KEEPS_CENTS = {
  selector: [
    "Property[key.name='maximumFractionDigits'][value.value=0]",
    // Q-279: "$" written before a value: "$12345.60" without its comma, "$—" for a missing price. `$${x}B` is an amount.
    // Not seen: "$" in an element or an expression of its own, with a space or a sign behind it, or in concat and join.
    'JSXText[value=/\\$$/] + JSXExpressionContainer',
    ...[0, 1, 2, 3, 4, 5].map((i) => `TemplateLiteral[quasis.${i}.value.raw=/\\$$/][quasis.${i}.tail=false][quasis.${i + 1}.value.raw!=/^[KMBT](?![A-Za-z])/]`),
    'BinaryExpression[operator="+"][left.value=/\\$$/]',
    'BinaryExpression[operator="+"][left.right.value=/\\$$/]',
  ].join(', '),
  message: 'Use formatPrice or formatCurrency from @/lib/format: a price keeps its cents and its comma, and a missing one is "—".',
}

// Q-272: a row of tabs made by hand lost the keyboard on three pages.
const TABS_HAVE_ONE_HOME = {
  selector: "JSXAttribute[name.name='role'] Literal[value=/^tab(list|panel)?$/]",
  message: 'Use Tabs, or TabList with tabPanelProps, from @/components/ui/Tabs: they own the names, the arrow keys and the focus.',
}

// Q-280: code called beside a test, not in it, belongs to no test. The weekly mutation run then tries every
// mutant of that code against all tests, which took it past its time limit. Not seen: a call through a helper, a
// route, a component, a dynamic import or `import * as`, and a function passed on by name. The time limit in stryker-weekly.yml catches those, once a week.
const COMPUTE_INSIDE_TESTS = {
  create(context) {
    const mutated = new Set()
    /** `describe` for describe, describe.each(rows) and describe.skip. */
    const nameOf = (callee) => (callee.type === 'MemberExpression' ? nameOf(callee.object) : callee.type === 'CallExpression' ? nameOf(callee.callee) : callee.name)
    /** Whether the code at `node` runs while the file is read, or in beforeAll. */
    const runsBesideTests = (node) => {
      for (let at = node.parent; at; at = at.parent) {
        if (!/Function/.test(at.type)) continue
        const isArgument = at.parent.type === 'CallExpression' && at.parent.arguments.includes(at)
        if (!isArgument || /^(it|test|beforeEach|afterEach|vi)$/.test(nameOf(at.parent.callee))) return false
      }
      return true
    }
    return {
      ImportDeclaration({ source, specifiers }) {
        // A list of tests is made from the fixtures and the execution model; both cost next to nothing.
        if (/(^@|\/)\/?lib\/(quant|options|backtest(?!\/(dataLoader|executionModel)))\//.test(source.value)) for (const { local } of specifiers) mutated.add(local.name)
      },
      CallExpression(node) {
        if (mutated.has(node.callee.name) && runsBesideTests(node)) {
          context.report({ node, message: 'Call this inside the test, or in beforeEach: beside it, the weekly mutation run tries every mutant of it against all tests.' })
        }
      },
    }
  },
}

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
    files: ['__tests__/**'],
    plugins: { quantan: { rules: { 'compute-inside-tests': COMPUTE_INSIDE_TESTS } } },
    rules: { 'quantan/compute-inside-tests': 'error' },
  },
  {
    files: ['app/**', 'components/**', 'hooks/**', 'lib/**'],
    rules: { 'no-restricted-syntax': ['error', YAHOO_CLIENT_NEEDS_LIMIT, SIGN_HAS_ONE_HOME, PRICE_KEEPS_CENTS, TABS_HAVE_ONE_HOME] },
  },
  {
    files: ['app/**', 'components/**', 'hooks/**', 'lib/**'],
    // `[ticker]` is a folder name here, not a glob character class.
    ignores: ['lib/data/yahooQuotes.ts', ...YAHOO_NOT_MOVED_YET.map((f) => f.replace(/[[\]]/g, '\\$&'))],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['yahoo-finance2', 'yahoo-finance2/*'], message: USE_YAHOO_ENTRY_POINT }] }],
      'no-restricted-syntax': ['error', YAHOO_CLIENT_NEEDS_LIMIT, SIGN_HAS_ONE_HOME, PRICE_KEEPS_CENTS, TABS_HAVE_ONE_HOME, { selector: 'ImportExpression[source.value=/^yahoo-finance2/]', message: USE_YAHOO_ENTRY_POINT }],
    },
  },
]

export default config
