/** Q-303, WCAG 2.4.2: every page has a title of its own. */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Metadata } from 'next'
import { NAV_ALL } from '@/components/SiteNav'

const APP = join(process.cwd(), 'app')
/** The first two belong to the redesign of the home page and the desk; /crypto only leads on to /crypto/btc. */
const EXEMPT = ['/', '/desk', '/crypto']
/** Addresses to try each dynamic route with. A new dynamic route needs a row. */
const EXAMPLES: Record<string, Record<string, string>[]> = {
  '/briefs/sector/[sector]': [{ sector: 'technology' }, { sector: 'energy' }],
  '/sector/[slug]': [{ slug: 'technology' }, { slug: 'energy' }],
  '/stock/[ticker]': [{ ticker: '%5EVIX' }, { ticker: 'BRK-B' }, { ticker: 'aapl' }],
}

type Params = Record<string, string>
type Module = {
  metadata?: Metadata
  generateMetadata?: (props: { params: Promise<Params> }) => Promise<Metadata>
}

const pageDirs = (readdirSync(APP, { recursive: true }) as string[])
  .filter((f) => /(^|[/\\])page\.(tsx|ts|jsx|js)$/.test(f))
  .map((f) => join(APP, f, '..'))
const routeOf = (dir: string) => '/' + relative(APP, dir).split(sep).join('/')

const isClient = (file: string) => /^\s*(\/\*[\s\S]*?\*\/\s*)?['"]use client['"]/.test(readFileSync(file, 'utf8'))

async function titleIn(file: string, params: Params): Promise<string | undefined> {
  if (!existsSync(file)) return undefined
  if (isClient(file)) {
    // Next refuses this in the build; a client page takes its title from a layout.
    expect(readFileSync(file, 'utf8')).not.toMatch(/export (const metadata|(async )?function generateMetadata)/)
    return undefined
  }
  const mod = (await import(/* @vite-ignore */ file)) as Module
  const meta = mod.generateMetadata ? await mod.generateMetadata({ params: Promise.resolve(params) }) : mod.metadata
  return meta?.title as string | undefined
}

/** The page's own title, or that of the nearest layout below the root one. */
async function ownTitle(dir: string, params: Params): Promise<string | undefined> {
  let title = await titleIn(join(dir, 'page.tsx'), params)
  for (let d = dir; title === undefined && d !== APP; d = join(d, '..')) {
    title = await titleIn(join(d, 'layout.tsx'), params)
  }
  return title
}

async function rootTitle() {
  const src = readFileSync(join(APP, 'layout.tsx'), 'utf8')
  const found = src.match(/title: \{\s*default: '([^']+)',\s*template: '([^']+)'/)
  expect(found, 'app/layout.tsx has a default title and a template').not.toBeNull()
  return { fallback: found![1], template: found![2] }
}

const titleAt = (route: string, params: Params = {}) => ownTitle(join(APP, route), params)

describe('page titles', () => {
  it('the root layout keeps the old title as default and adds the site name to others', async () => {
    expect(await rootTitle()).toEqual({ fallback: 'QUANTAN — Market Intelligence', template: '%s · QUANTAN' })
  })

  it('every page but the home page and the desk has a title no other page has', async () => {
    const { fallback, template } = await rootTitle()
    const routes = pageDirs.map(routeOf)
    expect(routes).toEqual(expect.arrayContaining(['/', '/backtest', '/stock/[ticker]', '/auth/signin']))
    const seen = new Map<string, string>([[fallback, '/']])
    for (const dir of pageDirs) {
      const route = routeOf(dir)
      if (EXEMPT.includes(route)) continue
      const examples = route.includes('[') ? EXAMPLES[route] : [{}]
      expect(examples, `${route} needs a row in EXAMPLES`).toBeDefined()
      for (const params of examples) {
        const where = `${route} ${Object.values(params).join()}`.trim()
        const title = await ownTitle(dir, params)
        expect(title, `${where} has no title`).toBeTruthy()
        expect(title, `${where} writes the site name twice`).not.toContain('QUANTAN')
        const full = template.replace('%s', title!)
        expect(seen.get(full), `${where} and ${seen.get(full)} share "${full}"`).toBeUndefined()
        seen.set(full, where)
      }
    }
  })

  it('a page in the menu has the name the menu gives it', async () => {
    const items = NAV_ALL.filter((i) => !EXEMPT.includes(i.href))
    expect(items.map((i) => i.href)).toContain('/crypto/btc')
    for (const item of items) expect(await titleAt(item.href), item.href).toBe(item.label)
  })

  it.each([
    ['%5EVIX', '^VIX'],
    ['^VIX', '^VIX'],
    ['VIX', 'VIX'],
    ['BRK-B', 'BRK.B'],
    ['brk.b', 'BRK.B'],
    ['aapl', 'AAPL'],
    ['GC%3DF', 'GC=F'],
    ['hello%20world', 'Unknown symbol'],
    ['%3Cscript%3E', 'Unknown symbol'],
    ['100%', 'Unknown symbol'],
  ])('stock page %s is titled %s', async (ticker, title) => {
    expect(await titleAt('/stock/[ticker]', { ticker })).toBe(title)
  })

  it.each([
    ['technology', 'Technology Sector', 'Technology brief'],
    ['consumer-discretionary', 'Consumer Disc. Sector', 'Consumer Disc. brief'],
    ['no-such-sector', 'Page not found', 'Sector not found'],
    ['%3Cscript%3E', 'Page not found', 'Sector not found'],
  ])('sector and brief of %s', async (slug, sector, brief) => {
    expect(await titleAt('/sector/[slug]', { slug })).toBe(sector)
    expect(await titleAt('/briefs/sector/[sector]', { sector: slug })).toBe(brief)
  })

  it('the 404 page is titled', async () => {
    expect(await titleIn(join(APP, 'not-found.tsx'), {})).toBe('Page not found')
  })
})
