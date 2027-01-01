/**
 * Q107-O2 — the WIRING, which no other gate in this repository can check.
 *
 * `tsc` and `vitest` cannot read GitHub Actions YAML, so a workflow that is wired
 * wrongly ships green. The first version of this file proved the point in the
 * worst way: red-team ran TEN mutations against it and every one survived. You
 * could DELETE the entire alerting mechanism and CI stayed green, because the
 * suite enumerated only files containing `schedule:` — and the mechanism itself,
 * `scheduled-failure-alert.yml`, is a `workflow_call` and has no schedule.
 *
 * The rule was fine. It never visited the thing it governed. Sixth time.
 *
 * And it missed a live break: `refresh-data.yml` shipped with a NESTED
 * `${{ ${{ … }} }}`, which is a compile error for the whole file. GitHub logged
 * three runs named after the file path with zero jobs — its signature for an
 * unparseable workflow — while every check in this repo stayed green. The weekly
 * refresh was dead again, in the very package meant to make failures visible.
 *
 * So this file now checks the MECHANISM, not just its callers.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join } from 'path'

const ROOT = join(__dirname, '../..')
const DIR = join(ROOT, '.github/workflows')
const read = (f: string) => readFileSync(join(DIR, f), 'utf8')

/** `.yaml` counts too — an extension allowlist is how a whole file type hides. */
const all = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))
const scheduled = all.filter((f) => /^\s*schedule:/m.test(read(f)))
/**
 * Jobs in a workflow, split by their own indentation.
 *
 * The first version tested `continue-on-error: true` against the WHOLE FILE, so a
 * workflow with one exempt job and one failable job read as "cannot fail" —
 * red-team added exactly that to `a11y-axe.yml` and the suite stayed green. A
 * file-level answer to a per-job question is an approximation wearing a
 * property's clothes.
 *
 * Regex rather than a YAML parse because this repo has no YAML dependency and
 * adding one to a test is its own risk; the shape it relies on (two-space job
 * keys under `jobs:`) is asserted below so a reformat cannot silently defeat it.
 */
function jobBlocks(f: string): Record<string, string> {
  const lines = read(f).split('\n')
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l))
  if (start === -1) return {}
  const out: Record<string, string> = {}
  let name: string | null = null
  for (const line of lines.slice(start + 1)) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
    if (m) { name = m[1]; out[name] = ''; continue }
    if (/^\S/.test(line) && line.trim() !== '') break // left the jobs: block
    if (name) out[name] += line + '\n'
  }
  return out
}

/** A job-level `continue-on-error: true` forces THAT job's result to `success`. */
const failableJobs = (f: string) =>
  Object.entries(jobBlocks(f))
    .filter(([, body]) => !/^\s*continue-on-error:\s*true/m.test(body))
    .map(([n]) => n)

const canFail = (f: string) => failableJobs(f).length > 0
const wired = (f: string) => read(f).includes('uses: ./.github/workflows/scheduled-failure-alert.yml')

const MECHANISM = 'scheduled-failure-alert.yml'
const RUNNER = 'scripts/ci/notify-scheduled-failure.mjs'

describe('Q107-O2 — the alerting mechanism itself exists and is intact', () => {
  it('the reusable workflow is present', () => {
    // M11: deleting this file survived the previous suite completely.
    expect(all).toContain(MECHANISM)
  })

  it('it invokes the runner, and the runner exists on disk', () => {
    // M12/M13: deleting the script, or replacing the `run:` with `echo`, both
    // survived. A workflow that runs nothing is indistinguishable from one that
    // works, until an outage.
    expect(read(MECHANISM)).toContain(`run: node ${RUNNER}`)
    expect(existsSync(join(ROOT, RUNNER))).toBe(true)
  })

  it('every local `uses: ./` target in every workflow exists', () => {
    const missing: string[] = []
    for (const f of all) {
      for (const m of read(f).matchAll(/uses:\s*\.\/(\S+)/g)) {
        if (!existsSync(join(ROOT, m[1]))) missing.push(`${f} -> ${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('the alert job can read the repo it checks out', () => {
    // Naming a permissions block ZEROES every scope not listed, and this job runs
    // actions/checkout. `contents: read` is required, not tidiness.
    const s = read(MECHANISM)
    expect(s).toMatch(/contents:\s*read/)
    expect(s).toMatch(/issues:\s*write/)
  })
})

describe('Q107-O2 — no workflow in this repo is unparseable', () => {
  it.each(all)('%s has no nested ${{ }} expression', (f) => {
    // THE ONE THAT WOULD HAVE CAUGHT THE LIVE BREAK. Actions expressions do not
    // nest; a nested one is a compile error for the ENTIRE file, and GitHub
    // reports it as a run named after the file path with zero jobs — which no
    // check-run query in this repo was looking at.
    const offenders = read(f)
      .split('\n')
      .map((l, i) => [i + 1, l] as const)
      .filter(([, l]) => /\$\{\{[^}]*\$\{\{/.test(l))
      .map(([n, l]) => `${f}:${n} ${l.trim().slice(0, 60)}`)
    expect(offenders).toEqual([])
  })

  it.each(all)('%s balances its ${{ and }} delimiters', (f) => {
    const s = read(f)
    expect((s.match(/\$\{\{/g) ?? []).length).toBe((s.match(/\}\}/g) ?? []).length)
  })
})

describe('Q107-O2 — every scheduled workflow that can fail raises an alert', () => {
  it('finds the scheduled workflows at all', () => {
    // Reachability first: an empty list makes everything below vacuous.
    expect(scheduled.length).toBeGreaterThanOrEqual(4)
  })

  it('leaves no failable scheduled workflow unwired', () => {
    // M2: adding a NEW failable scheduled workflow survived, because the suite
    // asserted a hardcoded list of three names instead of the property.
    expect(scheduled.filter((f) => canFail(f) && !wired(f))).toEqual([])
  })

  it('wires only workflows that can actually fail', () => {
    // The mirror: an alert on a job that can never report failure is decoration.
    expect(scheduled.filter((f) => !canFail(f) && wired(f))).toEqual([])
  })

  it.each(['refresh-data.yml', 'nightly-backtest.yml', 'stryker-weekly.yml'])(
    '%s is wired',
    (f) => expect(wired(f)).toBe(true),
  )

  it('every alert job runs with always(), not success() or failure()', () => {
    // A dependent job is SKIPPED when its `needs` job fails unless re-admitted.
    // always() also lets the success path close the issue.
    for (const f of all.filter(wired)) {
      expect(read(f).slice(read(f).indexOf('  alert:')), f).toMatch(/if:\s*always\(\)/)
    }
  })

  it('each caller reports its OWN filename, not another workflow’s', () => {
    // M16: pointing stryker's alert at refresh-data.yml survived, which would
    // merge two independent outages into one issue and clear both on either
    // recovery.
    for (const f of all.filter(wired)) {
      const block = read(f).slice(read(f).indexOf('  alert:'))
      expect(block, f).toMatch(new RegExp(`workflow:\\s*${f.replace('.', '\\.')}\\b`))
    }
  })

  it('each caller passes a conclusion derived from its own job result', () => {
    // M15: breaking the expression so `conclusion` is always empty survived. It
    // is now also survivable-proof at runtime — an unrecognised conclusion
    // ALERTS — but a silently empty input should still be caught here.
    for (const f of all.filter(wired)) {
      const block = read(f).slice(read(f).indexOf('  alert:'))
      expect(block, f).toMatch(/conclusion:\s*\$\{\{\s*needs\.[A-Za-z0-9_-]+\.result\s*\}\}/)
    }
  })

  it('no wired job is itself continue-on-error', () => {
    // M14: making the WIRED job continue-on-error survived. Its result would then
    // always be `success` and the alert could never fire — decoration again, one
    // level in.
    for (const f of all.filter(wired)) {
      expect(canFail(f), `${f} is wired but cannot report failure`).toBe(true)
    }
  })

  it('refresh-data tells the alert whether the red was a quarantine', () => {
    const s = read('refresh-data.yml')
    expect(s).toMatch(/outputs:\s*\n\s*(#[^\n]*\n\s*)*quarantine:/)
    expect(s).toContain('QUARANTINED')
  })
})

/**
 * Top-level permissions as `scope: level`, if the workflow declares a block at all.
 *
 * Returns `null` when there is no block — which is NOT the same as an empty one.
 * No block means the job inherits the repository default and may request what it
 * likes; an empty-but-present block would be a ceiling of nothing.
 */
function workflowPermissions(f: string): Set<string> | null {
  const lines = read(f).split('\n')
  const at = lines.findIndex((l) => /^permissions:\s*$/.test(l))
  if (at === -1) return null
  const out = new Set<string>()
  for (const line of lines.slice(at + 1)) {
    if (/^\S/.test(line) && line.trim() !== '') break
    const m = /^\s+([a-z-]+: (?:read|write))\b/.exec(line)
    if (m) out.add(m[1])
  }
  return out
}

/** What the alert job asks for in a caller, as `scope: level`. */
function alertPermissions(f: string): string[] {
  const block = jobBlocks(f)['alert'] ?? ''
  const at = block.indexOf('permissions:')
  if (at === -1) return []
  return [...block.slice(at).matchAll(/^\s+([a-z-]+: (?:read|write))\s*$/gm)].map((m) => m[1])
}

/** What is asked for and not granted; write includes read. */
const notGranted = (asked: string[], granted: Iterable<string>) => {
  const has = new Set(granted)
  return asked.filter((p) => !has.has(p) && !has.has(p.replace('read', 'write')))
}

describe('Q107-O2 — a workflow-level permissions block is a CEILING', () => {
  it('a workflow with a permissions block allows every scope its alert job requests', () => {
    // THIS COST A LIVE BREAK, twice over. A top-level `permissions:` block is a
    // ceiling, not a default: a job may narrow it and may never exceed it.
    // `refresh-data.yml` declared `contents: write` at workflow level while the
    // alert job asked for `issues: write`, so GitHub rejected the ENTIRE FILE —
    // `startup_failure`, zero jobs, verified live on run 33646555241. The weekly
    // refresh was dead on `main` for the third time in this package.
    //
    // The previous test asserted the alert job HAD `issues: write`. It did. What
    // was never checked is whether the workflow permitted it to take effect —
    // presence without reachability, one more time.
    // Without a block the jobs inherit the repo default, and there is nothing to compare.
    const limited = all.filter((f) => wired(f) && workflowPermissions(f) !== null)
    expect(limited).toContain('refresh-data.yml')
    // `permissions: read-all` on one line would look like no block here.
    for (const f of all) expect(read(f), f).not.toMatch(/^permissions:[ \t]*[^\s#]/m)
    for (const f of limited) {
      expect(notGranted(alertPermissions(f), workflowPermissions(f)!), `${f}: alert requests scopes outside the workflow ceiling`).toEqual([])
    }
  })

  it('the CALLER grants every scope the CALLED workflow asks for', () => {
    // THE SAME CEILING RULE, ONE LEVEL DOWN, and it cost a second live break.
    // A caller job's `permissions` is the ceiling for the reusable workflow it
    // invokes, exactly as a workflow-level block is the ceiling for its jobs.
    // Granting only `issues: write` zeroed `contents`, while the called job asks
    // for `contents: read` to run actions/checkout — so GitHub rejected the whole
    // file on EVERY wired workflow. nightly-backtest was dead for three days and
    // nothing alerted, because the alerting is what was broken.
    //
    // The previous test compared workflow-level against job-level and stopped
    // there. Checking one hop of a two-hop chain is not checking the chain.
    const asks = alertPermissions(MECHANISM)
    expect(asks.length, 'the called workflow declares no permissions — test would be vacuous').toBeGreaterThan(0)
    for (const f of all.filter(wired)) {
      const grants = alertPermissions(f)
      expect(grants.length, `${f}: caller grants nothing`).toBeGreaterThan(0)
      expect(notGranted(asks, grants), `${f}: called workflow asks for scopes the caller did not grant`).toEqual([])
    }
  })

  it('reads the ceiling and the request, rather than passing vacuously', () => {
    // Reachability: if either extractor returned nothing the assertion above is
    // empty-minus-empty and can never fail.
    expect(workflowPermissions('refresh-data.yml')).not.toBeNull()
    expect(workflowPermissions('refresh-data.yml')?.has('contents: write')).toBe(true)
    expect(alertPermissions('refresh-data.yml')).toContain('issues: write')
  })
})

describe('Q107-O2 — job parsing is real, not assumed', () => {
  it('finds the jobs in every workflow', () => {
    // Reachability: if jobBlocks returned {} the failable-job property collapses
    // to "nothing can fail" and every wiring assertion passes vacuously.
    for (const f of all) expect(Object.keys(jobBlocks(f)).length, f).toBeGreaterThan(0)
  })

  it('sees a11y as exempt today, by its ONE job carrying the flag', () => {
    expect(Object.keys(jobBlocks('a11y-axe.yml'))).toEqual(['axe'])
    expect(failableJobs('a11y-axe.yml')).toEqual([])
  })

  it('would see a second, unflagged job as failable', () => {
    // The mutation that survived the previous version: one exempt job plus one
    // failable job read as "cannot fail" because the flag was matched file-wide.
    expect(failableJobs('refresh-data.yml').length).toBeGreaterThan(0)
  })
})

describe('Q107-A23 — quarantine is understood by EVERY gate between fetch and commit', () => {
  const rd = () => read('refresh-data.yml')

  it('the fetch SCRIPT exports the quarantined set to GITHUB_OUTPUT', () => {
    // The producer is the script, not the workflow — an earlier version of this
    // test asserted a job-level `outputs:` entry that is not needed, because the
    // freshness step lives in the same job and reads steps.refresh.outputs
    // directly. The test was wrong, not the code; corrected rather than worked
    // around.
    //
    // Without this export the downstream gates cannot tell "held back on purpose"
    // from "the fetch failed", which is exactly how 55 clean refreshes were
    // discarded on run 33949824086.
    const script = readFileSync(join(ROOT, 'scripts/fetchBacktestData.mjs'), 'utf8')
    expect(script).toMatch(/GITHUB_OUTPUT/)
    expect(script).toMatch(/quarantined=\$\{quarantined\.join\(','\)\}/)
  })

  it('Q-287: the new data is tested after the fetch and before the push, and nothing excuses a failure', () => {
    const steps = rd().replace(/^ *#.*\n/gm, '').split(/^ {6}- /m)
    const only = (text: string) => {
      const found = steps.flatMap((s, i) => (s.includes(text) ? [i] : []))
      expect(found, text).toHaveLength(1)
      return found[0]
    }
    const [fetched, tested, pushed] = [only('node scripts/fetchBacktestData.mjs'), only('npm test'), only('land-through-ci.sh')]
    expect(fetched).toBeLessThan(tested)
    expect(tested).toBeLessThan(pushed)
    // The whole step, so that no `set +e`, `if:`, `shell:` or `continue-on-error` slips in.
    expect(steps[tested].trim().split(/\n\s*/)).toEqual(['name: Test the new data', 'run: |', 'npm run verify:integrity', 'npm test'])
    expect(steps[pushed].trim().split(/\n\s*/)).toEqual([
      'name: Commit, check with CI, then land on main', 'id: land', 'if: success()', 'env:', 'GH_TOKEN: ${{ github.token }}', 'run: |',
      'if git diff --quiet -- scripts/backtestData/; then',
      'echo "No data changes — skipping commit (fixtures verified fresh above)."', 'exit 0', 'fi',
      'git add scripts/backtestData/', `git commit -m "chore(data): weekly backtest data refresh ($(date -u +'%Y-%m-%d'))"`,
      'bash scripts/ci/land-through-ci.sh main', 'echo "pushed=true" >> "$GITHUB_OUTPUT"',
    ])
    expect(steps[fetched].trim().split(/\n\s*/)).toEqual([
      'name: Refresh backtest data from Yahoo Finance', 'id: refresh', 'run: |', 'set +e', 'node scripts/fetchBacktestData.mjs', 'code=$?', 'set -e',
      'echo "code=$code" >> "$GITHUB_OUTPUT"', 'if [ "$code" -eq 0 ] || [ "$code" -eq 2 ]; then exit 0; fi', 'exit $code',
    ])
    const red = only('Fail the run if anything was quarantined')
    expect(red).toBeGreaterThan(pushed)
    expect(steps[red]).toMatch(/^ *if: steps\.refresh\.outputs\.code == '2'$[\s\S]*^ *exit 1$/m)
    expect(rd()).not.toMatch(/^\s*(defaults|shell|continue-on-error):/m)
  })

  it.each([
    ['2', 'success', 'true', /every OTHER ticker refreshed/],
    ['2', 'success', '', /nothing was saved/], // no new data at all
    ['2', 'skipped', '', /nothing was saved/],
    ['0', 'skipped', '', /nothing was saved/],
    ['1', 'skipped', '', /nothing was saved/],
    ['0', 'failure', '', /did NOT land on main/],
    ['2', 'failure', '', /did NOT land on main/],
  ])('Q-287: fetch ended with %s, landing "%s", pushed="%s": the alert says what happened', (quarantine, landing, pushed, says) => {
    expect(rd()).toMatch(/^ {6}landing: \$\{\{ steps\.land\.outcome \}\}\n {6}pushed: \$\{\{ steps\.land\.outputs\.pushed \}\}$/m)
    // GitHub's `==`, `&&` and `||` on strings read the same in JavaScript.
    const text = /^ {6}detail: \$\{\{ (.*) \}\}$/m.exec(rd())?.[1] ?? ''
    const detail = new Function('needs', `return ${text}`)({ refresh: { outputs: { quarantine, landing, pushed } } })
    expect(detail).toMatch(says)
  })

  it('the freshness gate RECEIVES it', () => {
    const step = rd().slice(rd().indexOf('- name: Assert fixture freshness'))
    expect(step).toMatch(/QUARANTINED:\s*\$\{\{\s*steps\.refresh\.outputs\.quarantined\s*\}\}/)
  })

  it('the freshness gate EXEMPTS quarantined tickers instead of failing on them', () => {
    // Receiving the value and ignoring it would pass the test above while
    // behaving identically to not having it — presence without effect, which is
    // the defect this package has now shipped three separate times.
    const s = rd()
    expect(s).toContain('const QUARANTINED = new Set')
    expect(s).toMatch(/if \(QUARANTINED\.has\(ticker\)\) held\.push/)
    expect(s).toMatch(/held\.length > 0/)
  })

  it('a quarantined ticker is still REPORTED, not silently swallowed', () => {
    // Exempting must not mean hiding: a ticker quarantined week after week is a
    // real problem, and the only thing standing between that and silence is
    // this line plus the alert job.
    expect(rd()).toMatch(/intentionally held by the vintage guard/)
  })

  it('the alert detail does not assert a commit that a later gate can block', () => {
    // The text shipped saying "Clean fixtures WERE committed" while the freshness
    // gate had just prevented exactly that. An alert that states a falsehood is
    // worse than a terse one.
    expect(rd()).not.toContain('Clean fixtures WERE committed')
  })
})

describe('Q107-O2 — a11y is unwired only while it cannot fail', () => {
  it('says so if that ever changes', () => {
    // Covered by the property tests above too; kept explicit because the
    // exclusion is a judgement someone will revisit.
    const a11y = 'a11y-axe.yml'
    if (canFail(a11y)) expect(read(a11y)).toContain(MECHANISM)
    else expect(read(a11y)).not.toContain(MECHANISM)
  })
})
