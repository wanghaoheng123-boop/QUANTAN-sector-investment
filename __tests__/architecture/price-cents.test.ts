/** Q-260 — a price keeps its cents. In whole dollars the scale around a $5 share read "$5" at both ends. */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const messages = async (code: string, file: string) => (await new ESLint({ cwd: ROOT }).lintText(code, { filePath: join(ROOT, file) }))[0].messages
  .filter((m) => m.message.includes('a price keeps its cents')).length

it.each(['app/heatmap/page.tsx', 'components/options/MaxPainGauge.tsx', 'app/api/news/ticker/[ticker]/route.ts'])('whole dollars are refused in %s', async (file) => {
  expect(await messages("export const f = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`\n", file)).toBe(1)
  if (file.endsWith('.tsx')) {
    const jsx = (body: string) => messages(`export const F = ({ v }: { v: number }) => <b>${body}</b>\n`, file)
    for (const body of ['${v.toFixed(0)}', 'Low: ${v.toFixed(0)}']) expect(await jsx(body)).toBe(1)
    for (const body of ['{v.toFixed(0)}%', '${v.toFixed(2)}', '<i>$</i>{v.toFixed(0)}']) expect(await jsx(body)).toBe(0)
  }
  expect(await messages("import { formatPrice } from '@/lib/format'\nexport const f = (v: number) => formatPrice(v, 'USD')\n", file)).toBe(0)
})
