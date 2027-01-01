/**
 * Q-162 accountant gate F3 — the extended production smoke accepts a correct
 * refusal of the Research Score total.
 *
 * `scripts/smoke-production.mjs` required `typeof rs.total === 'number'`, so
 * once Q-162 made the total `null` with a reason for names with too few scored
 * pillars, a CORRECT refusal failed the extended smoke. This runs the REAL
 * script as a subprocess (the way every `run-smoke-*.mjs` wrapper runs it)
 * against a stub server on 127.0.0.1 — no network, no production — and reads
 * the one check line it prints.
 */
import { describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'

const SCRIPT = join(__dirname, '../../scripts/smoke-production.mjs')

/** Runs the smoke script against a stub whose /api/fundamentals/AAPL returns `body`; returns the researchScore check line. */
async function scoreCheckLine(body: unknown): Promise<string> {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(req.url?.startsWith('/api/fundamentals/AAPL') ? JSON.stringify(body) : '{}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [SCRIPT], {
        env: { ...process.env, SMOKE_BASE_URL: `http://127.0.0.1:${port}`, SMOKE_EXTENDED: '1', SMOKE_SKIP_SEARCH: '1' },
      })
      let buf = ''
      child.stdout.on('data', (d: Buffer) => { buf += d.toString() })
      child.stderr.on('data', (d: Buffer) => { buf += d.toString() })
      child.on('error', reject)
      child.on('close', () => resolve(buf))
    })
    const line = output.split('\n').find((l) => l.includes('fundamentals researchScore.total'))
    expect(line, `the script never reached the researchScore check:\n${output}`).toBeDefined()
    return line as string
  } finally {
    server.close()
  }
}

const REASON = '2 of 5 pillars have a score, carrying 40% of the declared weight; a total needs at least 60%.'

describe('Q-162 F3: smoke-production accepts a null total WITH a reason, and nothing looser', () => {
  it('a null total with a non-empty reason passes (was ✗)', async () => {
    expect(await scoreCheckLine({ researchScore: { total: null, totalUnavailableReason: REASON, pillars: [{}] } })).toContain('✓')
  })

  it('a numeric total in [0, 100] still passes', async () => {
    expect(await scoreCheckLine({ researchScore: { total: 55.9, totalUnavailableReason: null, pillars: [{}] } })).toContain('✓')
  })

  it.each([
    ['null total, no reason', { total: null, totalUnavailableReason: null }],
    ['null total, blank reason', { total: null, totalUnavailableReason: '   ' }],
    ['null total, reason field absent', { total: null }],
    ['total out of range', { total: 150, totalUnavailableReason: null }],
    ['total a string', { total: '55', totalUnavailableReason: null }],
  ])('%s fails', async (_label, researchScore) => {
    expect(await scoreCheckLine({ researchScore: { ...researchScore, pillars: [{}] } })).toContain('✗')
  })

  it('a missing researchScore fails', async () => {
    expect(await scoreCheckLine({})).toContain('✗')
  })
})
