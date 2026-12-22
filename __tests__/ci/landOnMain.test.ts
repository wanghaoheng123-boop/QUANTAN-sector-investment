/**
 * Q-097 — an automated commit reaches `main` only after CI has passed on that
 * exact commit.
 *
 * The weekly refresh used to run `git push origin HEAD:main`, which deployed to
 * production with no typecheck, test or build, and which branch protection
 * would reject. `scripts/ci/land-on-main.sh` is driven here end to end against a
 * real local git remote; only the GitHub API (`gh`) is a stub.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(__dirname, '../..')
const SCRIPT = join(ROOT, 'scripts/ci/land-on-main.sh')

let dir: string
let work: string
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()
const remoteRef = (ref: string) =>
  spawnSync('git', ['rev-parse', '--verify', '-q', ref], { cwd: join(dir, 'remote.git'), encoding: 'utf8' }).stdout.trim()

/** `gh api …` stub: answers the three calls the script makes and logs each one. */
function stubGh(opts: { conclusion: string; headSha?: string; noRun?: boolean }) {
  const bin = join(dir, 'gh')
  writeFileSync(bin, `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls.log"
case "$*" in
  *dispatches*) exit 0 ;;
  *workflows/ci.yml/runs*) ${opts.noRun ? 'echo ""' : `[[ "$*" == *"head_sha=${opts.headSha}"* ]] && echo 77`} ;;
  *actions/runs/77*) echo "completed ${opts.conclusion}" ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`)
  chmodSync(bin, 0o755)
}
const run = () => spawnSync('bash', [SCRIPT], {
  cwd: work, encoding: 'utf8',
  env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', POLL_SECONDS: '0', FIND_RUN_TRIES: '2' },
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'land-'))
  work = join(dir, 'work')
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
  git(dir, 'clone', '-q', 'remote.git', 'work')
  git(work, 'checkout', '-q', '-B', 'main')
  git(work, 'commit', '-q', '--allow-empty', '-m', 'base')
  git(work, 'push', '-q', 'origin', 'main')
  git(work, 'commit', '-q', '--allow-empty', '-m', 'data refresh')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('land-on-main.sh', () => {
  it('moves main to the commit when CI passed on it, and removes the side branch', () => {
    const sha = git(work, 'rev-parse', 'HEAD')
    stubGh({ conclusion: 'success', headSha: sha })
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(remoteRef('main')).toBe(sha)
    expect(remoteRef(`bot/land-${sha.slice(0, 12)}`)).toBe('')
    expect(readFileSync(join(dir, 'calls.log'), 'utf8')).toMatch(/dispatches.*ref=bot\/land-/)
  })

  it.each(['failure', 'cancelled', 'timed_out', 'skipped'])(
    'leaves main alone and exits non-zero when CI ends "%s", keeping the commit on the side branch', (conclusion) => {
      const base = remoteRef('main')
      const sha = git(work, 'rev-parse', 'HEAD')
      stubGh({ conclusion, headSha: sha })
      const r = run()
      expect(r.status).not.toBe(0)
      expect(remoteRef('main')).toBe(base)
      expect(remoteRef(`bot/land-${sha.slice(0, 12)}`)).toBe(sha)
    })

  it('does not land when CI never starts for this commit', () => {
    const base = remoteRef('main')
    stubGh({ conclusion: 'success', noRun: true })
    expect(run().status).not.toBe(0)
    expect(remoteRef('main')).toBe(base)
  })

  it('never overwrites a main that moved while CI ran', () => {
    const sha = git(work, 'rev-parse', 'HEAD')
    git(dir, 'clone', '-q', 'remote.git', 'other')
    git(join(dir, 'other'), 'commit', '-q', '--allow-empty', '-m', 'someone else')
    git(join(dir, 'other'), 'push', '-q', 'origin', 'HEAD:main')
    const moved = remoteRef('main')
    stubGh({ conclusion: 'success', headSha: sha })
    expect(run().status).not.toBe(0)
    expect(remoteRef('main')).toBe(moved)
  })
})

describe('no workflow pushes to main on its own', () => {
  const direct = /git\s+push\b[^\n]*(?::|\s)(?:refs\/heads\/)?main\b/
  const dir = join(ROOT, '.github/workflows')
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  const code = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/^\s*#.*$/gm, '')

  it('the detector fires on the line this replaced', () => {
    expect('          git push origin HEAD:main').toMatch(direct)
    expect('git push origin main').toMatch(direct)
  })

  it('every workflow uses the script instead', () => {
    expect(files).toContain('refresh-data.yml')
    expect(files.filter((f) => direct.test(code(f)))).toEqual([])
    expect(code('refresh-data.yml')).toContain('bash scripts/ci/land-on-main.sh')
  })

  it('ci.yml can be dispatched, which the script depends on', () => {
    expect(code('ci.yml')).toMatch(/^ {2}workflow_dispatch:/m)
  })
})
