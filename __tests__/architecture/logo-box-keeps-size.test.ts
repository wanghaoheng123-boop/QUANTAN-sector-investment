/**
 * Q-278 — a square box that centres its content stands in a row beside text. Without `shrink-0` the
 * text squeezes it: the logo in the footer was 14 of 20 px wide on a tablet, "BT" 25 of 40 on a phone.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const files = execFileSync('git', ['ls-files', 'app', 'components'], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.tsx'))
const boxes = files.flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)]
    .map(([, plain, template]) => ({ file, classes: (plain ?? template).split(/\s+/) }))
    .filter(({ classes }) => ['flex', 'items-center', 'justify-center'].every((c) => classes.includes(c)) && classes.some((c) => /^size-\d/.test(c) || (/^w-\d/.test(c) && classes.includes(c.replace('w-', 'h-'))))))

it('sees the boxes of the header, the footer and the pages', () => {
  for (const file of ['app/layout.tsx', 'app/backtest/page.tsx', 'app/briefs/BriefCard.tsx', 'components/crypto/BtcHeader.tsx']) expect(boxes.map((b) => b.file)).toContain(file)
  expect(boxes.filter((b) => b.file === 'app/layout.tsx')).toHaveLength(2)
})

it('none of them gives way to the text beside it', () => {
  expect(boxes.filter(({ classes }) => classes.filter((c) => /(^|:)(flex-)?shrink\b/.test(c)).join() !== 'shrink-0').map(({ file, classes }) => `${file}: ${classes.join(' ')}`)).toEqual([])
})
