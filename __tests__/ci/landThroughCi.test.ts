/**
 * Q-097 — an automated commit reaches `main` only after CI has passed on that
 * exact commit.
 *
 * The weekly refresh used to run `git push origin HEAD:main`, which deployed to
 * production with no typecheck, test or build, and which branch protection
 * would reject. `scripts/ci/land-through-ci.sh` is driven here end to end against a
 * real local git remote; only the GitHub API (`gh`) is a stub.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(__dirname, '../..')
const SCRIPT = join(ROOT, 'scripts/ci/land-through-ci.sh')

let dir: string
let work: string
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim()
const remoteRef = (ref: string) =>
  spawnSync('git', ['rev-parse', '--verify', '-q', ref], { cwd: join(dir, 'remote.git'), encoding: 'utf8' }).stdout.trim()

/**
 * `gh api …` stub. `find` and `poll` are answered in order, one entry per call,
 * the last repeating. `API_ERROR` behaves as real `gh` does on a 502: it prints
 * the error body to STDOUT and exits 1.
 */
const API_ERROR = '{"message":"Server Error","status":"502"}'
interface Gh { find: string[]; poll?: string[]; jobs?: Record<string, string>; fail?: 'dispatches' | 'jobs' | 'statuses' }
/** Answers are GitHub-shaped JSON run through the script's own --jq filter, as real `gh` does. */
function stubGh({ find, poll = ['completed success'], jobs = { test: 'success', build: 'success' }, fail }: Gh) {
  const json = (v: unknown) => JSON.stringify(v)
  const lines = {
    find: find.map((f) => (f === API_ERROR ? f : json({ workflow_runs: f ? [{ id: Number(f) }] : [] }))),
    poll: poll.map((p) => {
      if (p === API_ERROR) return p
      const [status, conclusion] = p.split(' ')
      return json({ status, conclusion: conclusion === 'none' ? null : conclusion })
    }),
    jobs: [json({ jobs: Object.entries(jobs).map(([name, conclusion]) => ({ name, conclusion })) })],
  }
  for (const [k, v] of Object.entries(lines)) {
    writeFileSync(join(dir, `${k}.txt`), v.join('\n') + '\n')
    rmSync(join(dir, `${k}.n`), { force: true })
  }
  const bin = join(dir, 'gh')
  writeFileSync(bin, `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls.log"
filter=.; prev=
for a in "$@"; do [ "$prev" = --jq ] && filter="$a"; prev="$a"; done
answer() { # nth line of the script file, the last one repeating
  n=$(( $(cat "${dir}/$1.n" 2>/dev/null || echo 0) + 1 )); echo $n > "${dir}/$1.n"
  total=$(wc -l < "${dir}/$1.txt"); [ $n -gt $total ] && n=$total
  line="$(sed -n "\${n}p" "${dir}/$1.txt")"
  case "$line" in *'"status":"502"'*) echo "$line"; exit 1 ;; esac
  printf '%s' "$line" | jq -r "$filter"
}
case "$*" in *${fail ?? 'nothing-fails'}*) echo '${API_ERROR}'; exit 1 ;; esac
case "$*" in
  *dispatches*|*statuses/*) exit 0 ;;
  *workflows/ci.yml/runs*) answer find ;;
  *actions/runs/77/jobs*) answer jobs ;;
  *actions/runs/77*) answer poll ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
`)
  chmodSync(bin, 0o755)
}
const run = (...args: string[]) => spawnSync('bash', [SCRIPT, ...(args.length ? args : ['main'])], {
  cwd: work, encoding: 'utf8',
  env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', POLL_SECONDS: '0', FIND_RUN_TRIES: '3', WAIT_RUN_TRIES: '4' },
})
const calls = () => readFileSync(join(dir, 'calls.log'), 'utf8')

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

describe('land-through-ci.sh', () => {
  const head = () => git(work, 'rev-parse', 'HEAD')
  const side = (sha: string) => remoteRef(`bot/land-${sha.slice(0, 12)}`)

  /** main untouched, non-zero exit, a visible message, commit kept. */
  function expectRefused(base: string, message: RegExp) {
    const r = run()
    expect(r.status).not.toBe(0)
    expect(r.stdout).toMatch(/::error title=Not landed on main::/)
    expect(r.stdout).toMatch(message)
    expect(remoteRef('main')).toBe(base)
    expect(side(head())).toBe(head())
  }

  it('waits for CI, then moves main to the commit and removes its own side branch only', () => {
    const sha = head()
    // Another run's branch: deleting it would break a landing in progress.
    git(work, 'push', '-q', 'origin', 'HEAD~1:refs/heads/bot/land-other')
    stubGh({ find: ['', '77'], poll: ['queued none', 'in_progress none', 'completed success'] })
    const r = run()
    expect(r.status, r.stderr + r.stdout).toBe(0)
    expect(remoteRef('main')).toBe(sha)
    expect(side(sha)).toBe('')
    expect(remoteRef('bot/land-other')).not.toBe('')
    expect(calls()).toMatch(/dispatches.*ref=bot\/land-/)
  })

  it('touches only the branch it is given, and refuses to guess one', () => {
    const base = remoteRef('main')
    git(work, 'push', '-q', 'origin', 'HEAD~1:refs/heads/scratch/x')
    stubGh({ find: ['77'] })
    expect(run('scratch/x').status).toBe(0)
    expect(remoteRef('scratch/x')).toBe(head())
    expect(remoteRef('main')).toBe(base)
    const none = spawnSync('bash', [SCRIPT], { cwd: work, encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'o/r' } })
    expect(none.status).not.toBe(0)
    expect(none.stderr).toMatch(/target-branch/)
  })

  it('looks CI up by this exact commit', () => {
    stubGh({ find: ['77'] })
    expect(run().status).toBe(0)
    expect(calls()).toContain(`head_sha=${head()}`)
  })

  it('records each passed job as a commit status BEFORE pushing, which rulesets need', () => {
    // GitHub does not count checks from a workflow_dispatch run toward a branch
    // ruleset's required checks; commit statuses do count.
    stubGh({ find: ['77'], jobs: { test: 'success', build: 'success', optional: 'skipped' } })
    expect(run().status).toBe(0)
    expect(calls()).not.toContain('context=optional')
    for (const job of ['test', 'build']) {
      expect(calls()).toMatch(new RegExp(`statuses/${head()}.*state=success.*context=${job}\\b`))
    }
  })

  it.each(['failure', 'cancelled', 'timed_out', 'skipped', 'neutral', 'action_required', 'stale', 'startup_failure'])('refuses when CI ends "%s", and posts no status', (c) => {
    const base = remoteRef('main')
    stubGh({ find: ['77'], poll: [`completed ${c}`] })
    expectRefused(base, new RegExp(`CI ended '${c}'`))
    expect(calls()).not.toContain('statuses/')
  })

  it('refuses when CI never starts, never finishes, or cannot be dispatched', () => {
    const base = remoteRef('main')
    stubGh({ find: [''] })
    expectRefused(base, /CI did not start/)
    stubGh({ find: ['77'], poll: ['in_progress none'] })
    expectRefused(base, /did not finish/)
    stubGh({ find: ['77'], fail: 'dispatches' })
    expectRefused(base, /could not be started/)
    stubGh({ find: ['77'], fail: 'jobs' })
    expectRefused(base, /job list could not be read/)
    stubGh({ find: ['77'], fail: 'statuses' })
    expectRefused(base, /could not be recorded/)
  })

  it('survives a failed API call while looking up and while polling', () => {
    stubGh({ find: [API_ERROR, '77'], poll: [API_ERROR, 'completed success'] })
    expect(run().status).toBe(0)
    expect(remoteRef('main')).toBe(head())
  })

  it('never reads an API error as a pass', () => {
    const base = remoteRef('main')
    stubGh({ find: ['77'], poll: [API_ERROR] })
    expectRefused(base, /did not finish/)
  })

  it('says nothing was kept when even the side branch cannot be pushed', () => {
    const base = remoteRef('main')
    stubGh({ find: ['77'] })
    writeFileSync(join(dir, 'remote.git/hooks/pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const r = run()
    expect(r.status).not.toBe(0)
    expect(r.stdout).toMatch(/::error title=Not landed on main::.*nothing was kept/)
    expect(remoteRef('main')).toBe(base)
  })

  it('never overwrites a main that moved while CI ran', () => {
    git(dir, 'clone', '-q', 'remote.git', 'other')
    git(join(dir, 'other'), 'commit', '-q', '--allow-empty', '-m', 'someone else')
    git(join(dir, 'other'), 'push', '-q', 'origin', 'HEAD:main')
    stubGh({ find: ['77'] })
    expectRefused(remoteRef('main'), /push to main was rejected/)
    // The push was refused, yet the statuses are there: they are posted first.
    expect(calls()).toContain('statuses/')
  })
})

describe('no workflow pushes on its own', () => {
  // Any `git push` at all: a bare one, or `git push origin HEAD`, also reaches
  // main from a checkout of main.
  const direct = /\bgit\b[^\n|;&]*\bpush\b|git\/refs\/heads/
  const dir = join(ROOT, '.github/workflows')
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
  const code = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/^\s*#.*$/gm, '')
  const refresh = code('refresh-data.yml')

  it('the detector fires on these ways to write it', () => {
    for (const s of ['git push origin HEAD:main', 'git push', 'git push origin HEAD', 'git -C . push origin HEAD:main', 'git -c a=b push', 'gh api -X PATCH repos/o/r/git/refs/heads/main']) {
      expect(s).toMatch(direct)
    }
  })

  it('every workflow uses the script instead', () => {
    expect(files).toContain('refresh-data.yml')
    expect(files.filter((f) => direct.test(code(f)))).toEqual([])
    // The whole line: `|| true` here would turn a refused landing green.
    expect(refresh).toMatch(/^\s*bash scripts\/ci\/land-through-ci\.sh main$/m)
    expect(refresh).toMatch(/id: land\n {8}if: success\(\)\n/)
    expect(refresh).not.toMatch(/continue-on-error/)
  })

  it('the workflow grants what the script needs, and ci.yml can be dispatched', () => {
    const top = refresh.slice(0, refresh.indexOf('\njobs:'))
    for (const p of ['contents', 'actions', 'statuses']) expect(top).toMatch(new RegExp(`^ {2}${p}: write$`, 'm'))
    expect(refresh).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/)
    expect(code('ci.yml')).toMatch(/^ {2}workflow_dispatch:/m)
  })

  it('a refused landing is not reported as a deliberate quarantine', () => {
    expect(refresh).toMatch(/landing: \$\{\{ steps\.land\.outcome \}\}/)
    const detail = /^\s*detail: .*$/m.exec(refresh)![0]
    expect(detail.indexOf("landing == 'failure'")).toBeGreaterThan(-1)
    expect(detail.indexOf("landing == 'failure'")).toBeLessThan(detail.indexOf("quarantine == '2'"))
    // "every OTHER ticker refreshed" is only true when data landed; a run without new data succeeds too.
    expect(detail).toMatch(/quarantine == '2' && needs\.refresh\.outputs\.pushed == 'true'/)
  })
})
