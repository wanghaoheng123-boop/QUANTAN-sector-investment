/** Q-226 — the sign of a figure comes from lib/format. A hand-made one printed "-0.00%" and "+-0.0%". */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const messages = async (code: string, file: string) => (await new ESLint({ cwd: ROOT }).lintText(code, { filePath: join(ROOT, file) }))[0].messages
  .filter((m) => m.message.includes('formatSignedPercent')).length

it.each(['app/heatmap/page.tsx', 'components/KLineChart.tsx', 'lib/briefs/sectorBrief.ts', 'app/api/chart/[ticker]/route.ts'])('a hand-made plus sign is refused in %s', async (file) => {
  expect(await messages("export const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`\n", file)).toBe(1)
  for (const body of ["(v > 0 ? '+' : '-')", "(v > 0 ? '+' : v < 0 ? '−' : '')", "(v > 0 && '+')", '`-${v}`', '`+${v}`', '`avg +${v}%`', '`up (+${v})`', '`+$${v}`', "'+' + v", "'−$' + v", "'avg +' + v", "v + ' (+' + v"]) expect(await messages(`export const f = (v: number) => ${body}\n`, file), body).toBeGreaterThan(0)
  if (file.endsWith('.tsx')) for (const jsx of ['<b>-{v}%</b>', '<b>+{v}%</b>', '<b> −{v}%</b>', '<b>(+{v}%)</b>', '<b>+${v}</b>']) expect(await messages(`export const F = ({ v }: { v: number }) => ${jsx}\n`, file), jsx).toBeGreaterThan(0)
  for (const join of ['`${a}-${b}`', '`toast-${a}-${b}`', '`${a} - ${b}`', "a + '-' + b", "a + ' - ' + b", "'x-' + b"]) expect(await messages(`export const f = (a: string, b: string) => ${join}\n`, file), join).toBe(0)
  expect(await messages("import { formatSignedPoints } from '@/lib/format'\nexport const f = (v: number) => formatSignedPoints(v)\n", file)).toBe(0)
})
