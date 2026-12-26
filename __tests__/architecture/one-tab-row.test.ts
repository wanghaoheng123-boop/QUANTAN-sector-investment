/** Q-272: three pages had a row of tabs of their own, and the keyboard did not work in any of them. */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const ROOT = join(__dirname, '../..')
const refused = async (jsx: string, file: string) => (await new ESLint({ cwd: ROOT }).lintText(`export const F = ({ role }: { role: string }) => ${jsx}\n`, { filePath: join(ROOT, file) }))[0].messages
  .some((m) => m.message.includes('components/ui/Tabs'))

it.each(['app/crypto/btc/page.tsx', 'app/stock/[ticker]/page.tsx', 'components/crypto/BtcTabBar.tsx', 'components/TickerChart.tsx'])('a row of tabs made by hand is refused in %s', async (file) => {
  for (const jsx of ['<div role="tablist" />', '<button role="tab" />', '<div role="tabpanel" />', "<button role={'tab'} />", "<b role={role ? 'tab' : undefined} />"]) expect(await refused(jsx, file), jsx).toBe(true)
  for (const jsx of ['<div role="table" />', '<div role="status">tab</div>', '<div id="tab" />']) expect(await refused(jsx, file), jsx).toBe(false)
})
