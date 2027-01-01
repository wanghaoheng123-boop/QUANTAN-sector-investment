/**
 * Q-260 — a price keeps its cents. In whole dollars the scale around a $5 share read "$5" at both ends.
 * Q-279 — and its comma: with "$" written by hand it was "$12345.60", and a missing price "$—".
 */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const messages = async (code: string, file: string) => (await new ESLint({ cwd: ROOT }).lintText(code, { filePath: join(ROOT, file) }))[0].messages
  .filter((m) => m.message.includes('a price keeps its cents')).length

it.each(['app/heatmap/page.tsx', 'components/options/MaxPainGauge.tsx', 'app/api/news/ticker/[ticker]/route.ts', 'hooks/useLivePrices.ts', 'lib/briefs/sectorBrief.ts'])('whole dollars are refused in %s', async (file) => {
  expect(await messages("export const f = (v: number) => `${v.toLocaleString('en-US', { maximumFractionDigits: 0 })} USD`\n", file)).toBe(1)
  if (file.endsWith('.tsx')) {
    const jsx = (body: string) => messages(`export const F = ({ v }: { v: number }) => <b>${body}</b>\n`, file)
    for (const body of ['${v.toFixed(0)}', 'Low: ${v.toFixed(0)}', '${v.toFixed(2)}', '${v}']) expect(await jsx(body)).toBe(1)
    for (const body of ['{v.toFixed(0)}%', '<i>$</i>{v.toFixed(0)}']) expect(await jsx(body)).toBe(0)
  }
  const text = (template: string) => messages(`export const f = (v: number) => \`${template}\`\n`, file)
  for (const template of ['$${v.toFixed(2)}', 'at $${v}, up', '${v} of $${v}', '${v} ${v} ${v} ${v} ${v} $${v}', '$${v}Target', '$${v} in all']) expect(await text(template), template).toBe(1)
  for (const template of ['$${(v / 1e9).toFixed(1)}B', '${v}% of it', '^${v}$']) expect(await text(template), template).toBe(0)
  for (const sum of ["'$' + v", "'at $' + v", "v + ' of $' + v"]) expect(await messages(`export const f = (v: number) => ${sum}\n`, file), sum).toBe(1)
  expect(await messages("import { formatPrice } from '@/lib/format'\nexport const f = (v: number) => formatPrice(v, 'USD')\n", file)).toBe(0)
})
