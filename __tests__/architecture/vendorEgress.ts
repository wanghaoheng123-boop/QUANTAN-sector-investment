/**
 * I8 — vendor egress detection.
 *
 * I8 says: "Before any feature exposes vendor data to end users, confirm the
 * licence permits it and record the finding." The Q-079 audit rated the RECORDING
 * half VIOLATED, and the reason was not that anyone disagreed with the rule — it
 * was that nothing anywhere asked the question. PR #147 turned the stock-page news
 * surface from synthetic to live Yahoo content, descends from the commit that
 * wrote I8, and shipped with no licence finding recorded.
 *
 * This module answers exactly one question: **what does this repository reach out
 * to?** It does not, and cannot, decide whether reaching out is permitted. That is
 * Q-082/Q-083 and it belongs to counsel. What it can do is make an unregistered
 * vendor a red test, so the question is forced BEFORE the feature ships rather
 * than a year afterwards.
 *
 * ## Why two kinds, and why that is the load-bearing decision
 *
 * The obvious implementation scans for URL literals. On this repo that finds
 * CoinGecko, Kraken, Coinbase, Bybit, OKX and FRED — and **misses Yahoo entirely**,
 * because `yahoo-finance2` is library-mediated across 21 files and never writes a
 * host. Yahoo is the vendor with the most surface area, the one PR #147 exposed,
 * and the one the audit names first. A URL-only guard would have been green on it.
 *
 * That is the reachability defect this repo has now hit in four packages: the rule
 * was right and the scan never visited the thing it governed. So the detector has
 * a second kind — every entry in `dependencies` AND `devDependencies` — and a
 * third for hosts assembled at runtime, which a literal scan structurally cannot
 * resolve.
 *
 * ## Pure function, deliberately
 *
 * Input is a virtual file set plus a manifest; there is no `fs` in here. Every
 * escape anyone thinks of becomes an executable test case instead of a paragraph
 * in a review document. See `vendor-licence-register.test.ts`.
 */

export type EgressKind =
  | 'http-host'
  | 'dynamic-host'
  | 'env-host'
  | 'npm-package'
  | 'pip-package'
  | 'published-data'

export interface EgressPoint {
  kind: EgressKind
  /**
   * `http-host` -> lowercased hostname.
   * `dynamic-host` -> the path of the file that builds a host at runtime.
   * `env-host`   -> the environment variable that supplies a host.
   * `npm-package` / `pip-package` -> the package name.
   * `published-data` -> a tracked path this repository REPUBLISHES.
   */
  id: string
  /** `path:line` for source hits, `package.json#<block>` for manifest hits. */
  where: string
}

export interface SourceFile {
  path: string
  source: string
}

/**
 * A package manifest. Deliberately an index signature rather than named blocks:
 * the first version declared `dependencies` and `devDependencies` and that WAS the
 * hole — `optionalDependencies` is installed by default, and `overrides` can point
 * an innocuous name at a vendor client via the `npm:other@1` form. Typing the
 * blocks by name would have made adding one an edit here as well as there.
 */
export interface Manifest {
  [block: string]: Record<string, string> | undefined
}

/**
 * Neutralise comments WITHOUT moving anything.
 *
 * Two defects here, both found by red-team, both worse than they look.
 *
 * **It was JS-only, and it ran on Python and YAML.** A YAML glob ending in a
 * double star, followed later by a double star and a slash, is a perfectly good JS
 * block comment — so the naive block-comment regex deleted **2387 characters, lines
 * 2 to 51, of `.github/workflows/stryker-weekly.yml`**, plus 161 more across five
 * `.py` files. (Spelled out in words on purpose: the first draft of this very
 * paragraph wrote the sequence literally and closed its own JSDoc block, which is
 * the defect reproducing itself inside its own explanation.)
 * A vendor host inside that span was invisible while the walker happily *visited*
 * the file. The rule was reachable; the PRE-PROCESSOR blinded it. And the
 * "CANNOT do" test that documented this asserted the safe half (`#`) while the
 * half that did the damage went untested — a passing test that ratified the bug.
 *
 * **It DELETED, so every line number after a comment was wrong.** `where` is
 * computed on the processed source, so 18 of 46 register citations pointed at
 * unrelated code — in the one artifact whose entire purpose is an auditable trail.
 *
 * Masking with spaces fixes both at once: comment bodies stop matching, and every
 * offset and newline survives, so `file:line` stays true.
 */
/**
 * Mask comment regions, tracking STRING STATE.
 *
 * The previous version was two regexes, and red-team showed the whole branch was
 * dead as a result. `stripComments` masked `(^|[^:])//…` as a line comment, which
 * is a STRICT SUPERSET of the contexts the protocol-relative URL branch accepts —
 * so the mask always ran first and `//host` had **zero reachable inputs in any
 * JS/TS file**. It worked only in `.py`/`.yml`, which is precisely where its two
 * tests lived. A rule that is correct and unreachable, for the sixth time in this
 * repository, and its own "CANNOT do" test explained the gap with a false reason.
 *
 * Worse, it was not merely latent: `String(x).split('//'); fetch('https://…')`
 * masked away a REAL vendor URL on the same line, and `curl -H "X-Id: #1" https://…`
 * did the same in shell. A `#` or `//` inside a string literal is not a comment,
 * and a masker that cannot tell the difference deletes evidence.
 *
 * So this is a scanner, not a regex: it walks the source tracking quote state and
 * masks only what is genuinely a comment. Masking preserves offsets (and newlines)
 * so `file:line` citations stay true — that property is load-bearing and was itself
 * a fix for 18 wrong citations.
 */
type CommentStyle = 'c-like' | 'hash'

function maskComments(src: string, style: CommentStyle): string {
  const out = src.split('')
  let i = 0
  let quote: string | null = null // ' " or ` when inside a string
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' '
  }

  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]

    if (quote) {
      if (c === '\\') { i += 2; continue }          // escape
      if (c === quote) quote = null
      else if (quote !== '`' && c === '\n') quote = null // unterminated line string
      i++
      continue
    }

    if (c === "'" || c === '"' || (style === 'c-like' && c === '`')) { quote = c; i++; continue }

    if (style === 'hash' && c === '#') {
      const nl = src.indexOf('\n', i); const to = nl === -1 ? src.length : nl
      blank(i, to); i = to; continue
    }
    if (style === 'c-like' && c === '/' && n === '/') {
      const nl = src.indexOf('\n', i); const to = nl === -1 ? src.length : nl
      blank(i, to); i = to; continue
    }
    if (style === 'c-like' && c === '/' && n === '*') {
      const close = src.indexOf('*/', i + 2)
      const to = close === -1 ? src.length : close + 2
      blank(i, to); i = to; continue
    }
    i++
  }
  return out.join('')
}

/**
 * Dispatch on the file's BASENAME extension. Dispatching on the full path treated
 * `docker/Dockerfile` and `ml/requirements.txt` as JS because the prefix did not
 * match — another red-team find.
 */
export const stripComments = (src: string, path = ''): string => {
  const base = path.split('/').pop() ?? ''
  const hash = /\.(py|ya?ml|sh|bash|toml)$/.test(base) || /^(Dockerfile|Procfile|requirements)/.test(base)
  return maskComments(src, hash ? 'hash' : 'c-like')
}

/**
 * Loopback is excluded as a PROPERTY, not as a named allowlist.
 *
 * The distinction matters and this repo has paid for it twice: Q-098 found that an
 * allowlist of module names and then an allowlist of directories were the same
 * defect one level up. "Does not leave the machine" is a fact about the address.
 * "Is called `fonts.googleapis.com`" is a judgement about a vendor, and judgements
 * belong in the register where a reviewer sees them in the diff.
 */
const isLoopback = (host: string): boolean =>
  host === 'localhost' ||
  host === '0.0.0.0' ||
  host === '[::1]' ||
  /^127\.\d+\.\d+\.\d+$/.test(host) ||
  host.endsWith('.localhost')

/**
 * A hostname must contain a dot or be a bare label; anything with a template hole,
 * a quote or whitespace in it was never a hostname. Returning `null` here routes
 * the hit to `dynamic-host` rather than inventing a vendor called `${base}`.
 */
function hostnameOf(raw: string): string | null {
  // Authority FIRST, then userinfo. Doing it the other way round split on an `@`
  // anywhere in the URL, so a Google Fonts query (`?family=…:wght@300;400`)
  // registered a vendor called `300`. Userinfo only exists before the first slash.
  const authorityRaw = raw.split(/[/?#]/)[0]
  const withoutUserinfo = authorityRaw.includes('@')
    ? authorityRaw.slice(authorityRaw.lastIndexOf('@') + 1)
    : authorityRaw
  const authority = withoutUserinfo.toLowerCase()
  // Strip the port BEFORE anything else. Without this `http://localhost:3000`
  // fails the hostname shape (a colon is not a legal host character), returns
  // null, and is reported as a DYNAMIC host — so four loopback sites, including
  // a CI workflow and a FastAPI CORS list, became permanent register noise and a
  // genuine env-built host with a port would have been misfiled beside them.
  // Caught by widening the walk, not by reading the regex.
  const cut = authority.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1) // IPv6 literal
    : authority.split(':')[0]
  if (cut === '' || /[${}'"`\s\\<>()]/.test(cut)) return null
  // Trailing punctuation from prose or a split string literal: "https://www." etc.
  const trimmed = cut.replace(/[.,;:]+$/, '')
  if (trimmed === '' || !/^[a-z0-9][a-z0-9.-]*$/.test(trimmed)) return null
  return trimmed
}

/**
 * Environment variables that can point this application at a host.
 *
 * THIS IS THE ROW THAT MATTERS MOST, and it exists because the first two kinds
 * were not enough. `lib/data/bloomberg/bridgeClient.ts` is a live, wired Bloomberg
 * data path consumed by `app/api/prices/route.ts` — and it contains **no URL and
 * no vendor package**. The host arrives entirely through `BLOOMBERG_BRIDGE_URL`.
 * A literal scan plus a manifest scan is green on the strictest-licensed vendor
 * in the industry.
 *
 * The name is the unit of registration, not the value: the value is deployment
 * configuration we cannot see, but "which variables can retarget this app" is a
 * fact about the source and is exactly the question I8 wants asked.
 *
 * Matched on the trailing token so `NEXT_PUBLIC_BASE_PATH` (a path, not a host)
 * does not qualify while `TRADING_AGENTS_BASE` does.
 */
const HOST_BEARING_NAME = /(?:^|_)(URL|URI|BASE|ENDPOINT|HOST|ORIGIN)$/

function envHostNames(source: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = []
  source.split('\n').forEach((line, i) => {
    // JS/TS: process.env.NAME and process.env['NAME']
    // Python: os.environ.get("NAME"), os.environ["NAME"], os.getenv("NAME")
    // Shell `export NAME=` and `NAME=` are included because the walk was widened
    // to .sh; a variable the walker can see but the matcher cannot is the
    // reachability defect with the roles reversed.
    const re = /(?:process\.env\.([A-Z0-9_]+)|process\.env\[['"]([A-Z0-9_]+)['"]\]|os\.environ(?:\.get)?\(?\[?['"]([A-Z0-9_]+)['"]|os\.getenv\(\s*['"]([A-Z0-9_]+)['"]|^\s*(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const name = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]
      if (name && HOST_BEARING_NAME.test(name)) out.push({ name, line: i + 1 })
    }
    // `const { VENDOR_BASE_URL } = process.env` — the destructured read, which the
    // dotted-access matcher never saw.
    const d = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*process\.env/g
    let dm: RegExpExecArray | null
    while ((dm = d.exec(line)) !== null) {
      for (const part of dm[1].split(',')) {
        const name = part.split(':')[0].trim()
        if (/^[A-Z0-9_]+$/.test(name) && HOST_BEARING_NAME.test(name)) out.push({ name, line: i + 1 })
      }
    }
  })
  return out
}

/**
 * Python dependencies.
 *
 * Added after review, and the omission is instructive: this file already carried a
 * test named "catches a vendor client added to devDependencies" — the second block
 * of the manifest it read — while an entire SECOND MANIFEST went unvisited.
 * `requirements.txt` declares `yfinance`, `akshare` and `tradingagents`, all
 * vendor-bearing, none of them recorded. Reading one block of one manifest and
 * calling it "every dependency" is the reachability defect with a narrower scope,
 * not a different defect.
 */
function pipPackages(source: string): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = []
  source.split('\n').forEach((raw, i) => {
    const line = raw.split('#')[0].trim()
    if (!line || line.startsWith('-')) return
    // `pkg`, `pkg>=1.2`, `pkg[extra]>=1.2`, `pkg==1.0`
    const m = /^([A-Za-z0-9._-]+)(\[[^\]]*\])?\s*([<>=!~].*)?$/.exec(line)
    if (m) out.push({ name: m[1].toLowerCase(), line: i + 1 })
  })
  return out
}

/**
 * Data this repository REPUBLISHES, as opposed to data it fetches.
 *
 * The mechanism above detects EGRESS. I8 governs EXPOSURE, and those are different
 * sets — the difference contains the largest redistribution act in this project.
 * `scripts/backtestData/` holds 57 tracked files, 13 MB of vendor-derived daily
 * OHLCV, in a repository `gh repo view` reports as PUBLIC, and
 * `.github/workflows/refresh-data.yml` stages and pushes a refreshed bulk copy
 * every week from a bot, with every prior vintage retained in git objects forever.
 *
 * No host is reached, no dependency added, no environment variable read — so every
 * earlier kind here is blind to it, while it is a more complete exposure of vendor
 * data to end users than any UI surface in the platform.
 *
 * Detected as a property of the workflow: a path staged with `git add` in a file
 * that also pushes, itself or through a repository script it runs. The second
 * half was added when Q-097 moved the bot's push into scripts/ci/land-through-ci.sh
 * and this detector went blind to a publication that had not stopped.
 */
function publishedPaths(
  path: string, source: string, pushingScripts: readonly string[],
): { target: string; line: number }[] {
  if (!/\.ya?ml$/.test(path)) return []
  if (!/git\s+push/.test(source) && !pushingScripts.some((s) => source.includes(s))) return []
  const out: { target: string; line: number }[] = []
  source.split('\n').forEach((line, i) => {
    const m = /git\s+add\s+(?:-[A-Za-z]+\s+)*([^\s;&|]+)/.exec(line)
    if (m && m[1] !== '.' && m[1] !== '-A') out.push({ target: m[1], line: i + 1 })
  })
  return out
}

/**
 * Detect every point at which this repository reaches a host it does not own, and
 * every third-party package that could reach one on its behalf.
 *
 * Returns one point per DISTINCT (kind, id, where) so that a vendor used in ten
 * files produces ten pieces of evidence rather than one.
 */
export function detectEgress(files: SourceFile[], manifest: Manifest = {}): EgressPoint[] {
  const points: EgressPoint[] = []
  const seen = new Set<string>()

  const push = (p: EgressPoint) => {
    const key = `${p.kind}|${p.id}|${p.where}`
    if (seen.has(key)) return
    seen.add(key)
    points.push(p)
  }

  const pushingScripts = files
    .filter((f) => !/\.ya?ml$/.test(f.path) && !/\.test\.tsx?$/.test(f.path)
      && /git\s+push/.test(stripComments(f.source, f.path)))
    .map((f) => f.path)

  for (const file of files) {
    const lines = stripComments(file.source, file.path).split('\n')
    lines.forEach((line, i) => {
      const where = `${file.path}:${i + 1}`
      // Match the scheme plus everything up to the first delimiter that cannot
      // appear in a URL. Template holes are captured deliberately so they can be
      // classified as dynamic rather than silently dropped.
      // Schemes that FETCH, plus the protocol-relative form the scheme-anchored
      // version missed. `wss:` is listed explicitly rather than caught by accident:
      // `wss://ws.kraken.com` and `wss://ws-feed.exchange.coinbase.com` are live
      // browser-direct market-data feeds that every earlier version of this file
      // was blind to.
      //
      // The bare `//` form is guarded on BOTH sides, because an unguarded one is
      // worse than not having it: Python's integer division (`total // 2`) and a
      // YAML glob both produced phantom vendors on the real tree. It must follow a
      // string or expression boundary and precede something host-shaped.
      // Column is carried into `where` for dynamic hosts (see below): push()
      // dedupes on kind|id|where, so a line-granular key let a second assembled
      // host be appended to an existing line without moving dynamic_sites.
      const re = /(?:\b(?:https?|wss?):\/\/|(?<=['"`(=,\s])\/\/(?=[a-z0-9][a-z0-9.-]*\.[a-z]{2,}))([^\s'"`)\],;<>]*)/gi
      let m: RegExpExecArray | null
      while ((m = re.exec(line)) !== null) {
        const raw = m[1]
        const host = hostnameOf(raw)
        if (host === null) {
          // A BARE SCHEME IS NOT A DYNAMIC HOST. `<code>https://</code>` in setup
          // copy has an empty authority; the old masker mangled JSX badly enough
          // that two such phantoms were registered as real dynamic-host rows and
          // sat in the register for two days. An assembled host leaves a mark —
          // an interpolation delimiter — and a scheme mentioned in prose does not.
          if (raw === '') continue
          // `https://${vercelHost}` and friends: not knowable from source, so the
          // FILE is the unit that must be registered.
          push({ kind: 'dynamic-host', id: file.path, where: `${file.path}:${i + 1}:${m.index}` })
          continue
        }
        if (isLoopback(host)) continue
        push({ kind: 'http-host', id: host, where })
      }
    })

    for (const { name, line } of envHostNames(stripComments(file.source, file.path))) {
      push({ kind: 'env-host', id: name, where: `${file.path}:${line}` })
    }

    if (/(^|\/)requirements[^/]*\.txt$/.test(file.path)) {
      for (const { name, line } of pipPackages(file.source)) {
        push({ kind: 'pip-package', id: name, where: `${file.path}:${line}` })
      }
    }

    for (const { target, line } of publishedPaths(file.path, file.source, pushingScripts)) {
      push({ kind: 'published-data', id: target, where: `${file.path}:${line}` })
    }
  }

  // EVERY block. Reading two named blocks left the same hole one key over:
  // `optionalDependencies` is installed by default, and `overrides` can redirect an
  // innocuous name to a vendor client via `"pkg": "npm:other@1"`. Enumerating the
  // manifest's own keys means a block npm adds later is covered without an edit.
  const DEP_BLOCKS = Object.keys(manifest).filter((k) => /[Dd]ependencies$|^overrides$/.test(k))
  for (const block of DEP_BLOCKS) {
    const names = Object.keys(manifest[block] ?? {}).sort()
    for (const name of names) {
      push({ kind: 'npm-package', id: name, where: `package.json#${block}` })
    }
  }

  return points
}

/** Collapse evidence so a register row is compared against one id, not N hits. */
export function distinctIds(points: EgressPoint[]): Map<string, EgressPoint[]> {
  const out = new Map<string, EgressPoint[]>()
  for (const p of points) {
    const key = `${p.kind}|${p.id}`
    const bucket = out.get(key)
    if (bucket) bucket.push(p)
    else out.set(key, [p])
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// The register comparator.
//
// Kept here, beside the detector and free of `fs`, so that the real tree and a
// three-line virtual file set travel through EXACTLY the same code. Q-079 left
// seven mutations described in a review document; Q-098 turned them into tests
// and found that three of them had never been reachable. Prose does not run.
// ─────────────────────────────────────────────────────────────────────────────

export type LicenceStatus =
  | 'NONE_NO_AGREEMENT'
  | 'PERMITTED'
  | 'RESTRICTED'
  | 'UNVERIFIED'
  | 'NOT_APPLICABLE'

export interface RegisterEntry {
  kind: EgressKind
  id: string
  lifecycle: 'active' | 'withdrawn'
  classification: string
  vendor: string
  end_user_exposed: boolean
  authenticated: boolean
  licence_status: LicenceStatus
  finding: string
  recorded_by: string
  recorded_on: string
  evidence?: string[]
  routes_to?: string[]
  /** Required when the row is end-user exposed: where the redistribution question stands. */
  redistribution_position?: string
  /** Required by `PERMITTED`: the document that permits it. */
  licence_evidence?: string
  withdrawn_on?: string
  withdrawn_reason?: string
  /**
   * Required on `dynamic-host` rows: how many unresolvable host expressions this
   * file contained when the finding was recorded.
   *
   * Without it a registered dynamic-host file is a LAUNDERING VEHICLE. `lib/appUrl.ts`
   * is recorded as first-party; appending `fetch(`https://${h}.polygon.io/v2`)` to it
   * added a second dynamic site, the row still matched on the file path, and the
   * suite stayed green. Counting sites rather than pinning line numbers survives a
   * reformat while still refusing a new one.
   */
  dynamic_sites?: number
  /**
   * The public surfaces — routes, pages, layouts, middleware — that reach this
   * egress point through the import graph. Computed by `attributeSurfaces`, never
   * typed in.
   *
   * Required on an end-user-exposed row that any surface reaches, because I8's
   * trigger is EXPOSURE, not egress: *"before any feature exposes vendor data to
   * end users."* Without it, a new route importing `bridgeClient` and serving
   * Bloomberg reaches no new host, adds no dependency and reads no new env var,
   * so every earlier rule here stays green (Q107-S9).
   *
   * The recorded set must EQUAL the computed set. An earlier draft failed on
   * additions only, calling over-recording "the safe direction"; red-team then
   * disarmed the rule by padding every list with all 46 surfaces, after which no
   * addition was possible and the suite stayed green. A padded list cannot
   * register a new surface, so an inaccurate one switches the gate off rather
   * than erring safely.
   */
  exposed_via?: string[]
  cross_reference?: string
}

export interface Violation {
  rule: string
  kind: EgressKind
  id: string
  detail: string
}

/**
 * The FILE part of an egress `where` or a register `evidence` citation.
 * `app/api/x/route.ts:118` -> `app/api/x/route.ts`
 * `package.json#dependencies` -> `package.json`
 * Windows-style drive letters are not a concern here; every path in this repo
 * is posix-relative.
 */
const evidenceFileOf = (where: string): string => where.split('#')[0].split(':')[0]

const key = (kind: EgressKind, id: string) => `${kind}|${id}`
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Compare what the repository reaches against what has been recorded.
 *
 * Returns every violation rather than throwing on the first, because the useful
 * output of a compliance gate is the whole list.
 *
 * `surfaces` maps `kind|id` to the public surfaces that reach it, from
 * `attributeSurfaces`. It is REQUIRED rather than optional on purpose: an
 * optional parameter is precisely how a rule ends up with zero reachable
 * instances, which is the defect this repository has now shipped seven times. A
 * required parameter makes `tsc` the thing that notices a forgotten call site.
 */
export function checkRegister(
  points: EgressPoint[],
  entries: RegisterEntry[],
  surfaces: ReadonlyMap<string, readonly string[]>,
  /**
   * The files the walk actually visited. REQUIRED for the same reason
   * `surfaces` is: rule 9 must be able to tell "this evidence is wrong" from
   * "this evidence names something I never looked at", and an optional
   * parameter is how that distinction quietly becomes the second one forever.
   */
  files: readonly SourceFile[],
): Violation[] {
  const v: Violation[] = []
  const byKey = new Map<string, RegisterEntry>()

  for (const e of entries) {
    const k = key(e.kind, e.id)
    if (byKey.has(k)) {
      v.push({ rule: 'duplicate-row', kind: e.kind, id: e.id, detail: 'the same (kind, id) is recorded twice; findings would disagree silently' })
      continue
    }
    byKey.set(k, e)
  }

  const detected = distinctIds(points)

  // 1. Anything reached must be recorded. This is the gate.
  for (const [k, hits] of detected) {
    if (byKey.has(k)) continue
    const [kind, ...rest] = k.split('|')
    v.push({
      rule: 'unregistered',
      kind: kind as EgressKind,
      id: rest.join('|'),
      detail:
        `reached from ${hits[0].where}${hits.length > 1 ? ` (+${hits.length - 1} more)` : ''} ` +
        `with no row in reviews/vendor-licence-register.json. I8: confirm the licence permits it AND record the finding.`,
    })
  }

  for (const e of entries) {
    const live = detected.has(key(e.kind, e.id))

    // 2. Lifecycle. A row whose surface is gone is marked withdrawn, NEVER deleted:
    //    withdrawing is the outcome I8 offers as the alternative to a finding, and
    //    if that turned the gate red, destroying the audit trail would be the way
    //    to green — the same shape as a floor that punishes logging more trials.
    if (e.lifecycle === 'active' && !live) {
      v.push({ rule: 'stale-active', kind: e.kind, id: e.id, detail: 'recorded active but nothing reaches it. Mark it withdrawn with a date and a reason — do not delete the row.' })
    }
    if (e.lifecycle === 'withdrawn') {
      if (live) {
        v.push({ rule: 'withdrawn-but-live', kind: e.kind, id: e.id, detail: 'recorded withdrawn, but the tree still reaches it. The claim and the code disagree.' })
      }
      if (!e.withdrawn_on || !ISO_DATE.test(e.withdrawn_on) || !e.withdrawn_reason?.trim()) {
        v.push({ rule: 'withdrawn-without-reason', kind: e.kind, id: e.id, detail: 'withdrawn rows need withdrawn_on (YYYY-MM-DD) and withdrawn_reason' })
      }
    }

    // 3. The finding must actually be a finding.
    if (!e.finding?.trim()) v.push({ rule: 'missing-finding', kind: e.kind, id: e.id, detail: 'a row with no finding records nothing' })
    if (!e.recorded_by?.trim()) v.push({ rule: 'missing-recorder', kind: e.kind, id: e.id, detail: 'a finding with no name on it cannot be questioned' })
    if (!ISO_DATE.test(e.recorded_on ?? '')) v.push({ rule: 'bad-recorded-on', kind: e.kind, id: e.id, detail: 'recorded_on must be YYYY-MM-DD; a finding without a vintage cannot be known to be stale' })

    // 4. PERMITTED is the only status that closes the question, so it is the only
    //    one that can be typed in to turn this suite green. It costs a document.
    if (e.licence_status === 'PERMITTED' && !e.licence_evidence?.trim()) {
      v.push({ rule: 'permitted-without-evidence', kind: e.kind, id: e.id, detail: 'PERMITTED requires licence_evidence naming the agreement that permits it' })
    }

    // 5. A licence that forbids the use cannot coexist with a live surface.
    if (e.licence_status === 'RESTRICTED' && e.lifecycle === 'active' && live) {
      v.push({ rule: 'restricted-but-active', kind: e.kind, id: e.id, detail: 'a licence recorded as NOT permitting this use, with the surface still live. Withdraw the surface.' })
    }

    // 6. A registered dynamic-host file may not quietly grow new ones.
    if (e.kind === 'dynamic-host' && e.lifecycle === 'active') {
      const actual = detected.get(key(e.kind, e.id))?.length ?? 0
      if (typeof e.dynamic_sites !== 'number') {
        v.push({ rule: 'dynamic-sites-unrecorded', kind: e.kind, id: e.id, detail: 'dynamic-host rows must record dynamic_sites, or the file launders every later unresolvable host' })
      } else if (actual > e.dynamic_sites) {
        v.push({ rule: 'dynamic-sites-increased', kind: e.kind, id: e.id, detail: `recorded ${e.dynamic_sites} unresolvable host expressions, found ${actual}. A new one was added to an already-registered file.` })
      }
    }

    // 7. Anything users can see carries the redistribution question explicitly, so
    //    that "we never thought about it" and "we thought about it and it is open"
    //    cannot be confused for one another.
    if (e.end_user_exposed && !e.redistribution_position?.trim()) {
      v.push({ rule: 'exposed-without-position', kind: e.kind, id: e.id, detail: 'end-user-exposed rows must state where the redistribution question stands' })
    }

    // 8. The EXPOSURE SURFACE may not quietly grow (Q107-S9).
    //
    //    Rules 1-7 all key on EGRESS: a host, a package, an env var. A new public
    //    route that imports an existing vendor client reaches nothing new, so all
    //    seven stay green while the surface serving that vendor to end users
    //    doubles. I8's trigger condition is the exposure, not the egress.
    //
    //    Scoped to end-user-exposed rows because that is I8's own wording, not
    //    because it is convenient. Tracking all 93 rows would attach a 40-entry
    //    list to `next` and a 27-entry list to KV_REST_API_URL, and a register
    //    nobody reads records nothing.
    if (e.end_user_exposed && e.lifecycle === 'active') {
      const reached = surfaces.get(key(e.kind, e.id)) ?? []
      if (reached.length > 0) {
        if (!Array.isArray(e.exposed_via)) {
          v.push({
            rule: 'surfaces-unrecorded',
            kind: e.kind, id: e.id,
            detail:
              `${reached.length} public surface(s) reach this vendor through the import graph and exposed_via is absent. ` +
              `I8 governs EXPOSURE: record which surfaces serve it. Reached from ${reached.join(', ')}.`,
          })
        } else {
          //  SET EQUALITY, not containment.
          //
          //  The first version fired on additions only, reasoning that an
          //  over-recorded surface overstates the exposure and is therefore the
          //  safe direction. **That was wrong, and red-team disarmed the rule with
          //  it:** union every row's exposed_via with all 46 public surfaces and
          //  no addition is ever possible again, so rule 8 becomes permanently
          //  unfirable while the suite stays green. Over-recording is not a
          //  cautious error here — it is the way to switch the gate off.
          //
          //  The `dynamic_sites` precedent does not transfer. That rule counts
          //  unresolvable expressions and cannot tell WHICH one moved, so it can
          //  only compare magnitudes. This one holds exact paths, so it can
          //  demand the recorded set BE the computed set. The detail line prints
          //  the computed list, which makes the repair a copy-paste rather than
          //  an invitation to pad.
          const recorded = new Set(e.exposed_via)
          const added = reached.filter((s) => !recorded.has(s))
          const stale = e.exposed_via.filter((s) => !reached.includes(s))
          if (added.length > 0) {
            v.push({
              rule: 'surface-added',
              kind: e.kind, id: e.id,
              detail:
                `${added.join(', ')} now reach(es) this vendor and is not in exposed_via. ` +
                `A new surface exposing vendor data to end users is I8's trigger condition: confirm the licence permits it AND record the finding. ` +
                `Computed set: ${reached.join(', ')}.`,
            })
          }
          if (stale.length > 0) {
            v.push({
              rule: 'surface-stale',
              kind: e.kind, id: e.id,
              detail:
                `exposed_via lists ${stale.join(', ')}, which no longer reach(es) this vendor. ` +
                `A padded list cannot register a new surface, so an inaccurate one disarms the rule rather than erring safely. ` +
                `Computed set: ${reached.join(', ')}.`,
            })
          }
        }
      }
    }
  }

  // ─── 9. `evidence` must be checkable, and must check out (Q-111) ───────────
  //
  // `RegisterEntry.evidence` was declared, carried by all 94 rows, and read by
  // NOTHING — the same built-and-inert shape as `_cached` (Q-101) and
  // `QuoteProvenance` (I1), in the one artifact whose entire purpose is an
  // auditable trail. Q107-S9's own diagnosis was "an unchecked field drifted",
  // and its fix added a SECOND field beside it rather than a reader for the
  // first.
  //
  // WHAT `evidence` ACTUALLY MEANS, established by reading all 94 rows rather
  // than assumed: it is the USE TRAIL, not the detection point. An npm package
  // is DETECTED in `package.json#dependencies` but cited at the routes that
  // import it; an env-host is detected where the variable is read but cited at
  // the callers that reach it. A first draft of this rule required every
  // citation to sit on a detected point and produced ten false positives on
  // legitimate rows — the same mistake the ticket warned about for
  // `exposed_via`, one field along.
  //
  // So the rule is: at least ONE citation must land on a detected egress point
  // for this row. That catches evidence which has drifted entirely off the
  // thing it documents, while leaving the use trail alone.
  //
  //   evidence-unsupported : NO citation lands on this row's egress. The trail
  //                          no longer starts anywhere real.
  //   evidence-unwalked    : a citation names a file outside everything the
  //                          walk touched, so it cannot be checked AT ALL.
  //                          A violation, NOT a silent skip — an unreachable
  //                          rule is the defect this repository has shipped
  //                          eight times, and evidence pointing outside the
  //                          walk is exactly how this one would arrive.
  //
  // Withdrawn rows are exempt: their evidence describes history and the tree is
  // expected to have moved on. `withdrawn-but-live` covers the case where it
  // has not.
  //
  // NOT CHECKED: that a row HAS evidence at all. Every real row does, but
  // making it mandatory here would fail every synthetic fixture that exercises
  // an unrelated rule, and a guard that forces unrelated tests to carry
  // ceremony is how fixtures start lying. Asserted instead against the real
  // register, where it belongs.
  {
    const walked = new Set(files.map((f) => f.path))
    // Manifests never appear in `files` — they arrive as a separate parameter —
    // but every npm point cites one in `where`, so the points themselves say
    // which manifest paths this run can see.
    const verifiable = new Set([...walked, ...points.map((p) => evidenceFileOf(p.where))])

    for (const e of entries) {
      if (e.lifecycle !== 'active') continue
      const cites = e.evidence ?? []
      if (cites.length === 0) continue

      const supporting = new Set((detected.get(key(e.kind, e.id)) ?? []).map((p) => evidenceFileOf(p.where)))
      let anchored = false
      for (const cite of cites) {
        const file = evidenceFileOf(cite)
        if (supporting.has(file)) { anchored = true; continue }
        if (!verifiable.has(file)) {
          v.push({ rule: 'evidence-unwalked', kind: e.kind, id: e.id, detail: `evidence cites ${cite}, which nothing in this walk visited. The citation cannot be checked, so it cannot be relied on.` })
        }
      }
      if (!anchored) {
        v.push({ rule: 'evidence-unsupported', kind: e.kind, id: e.id, detail: `none of this row's ${cites.length} evidence citation(s) lands on a detected egress point for it — the trail no longer starts anywhere real` })
      }
    }
  }

  return v
}
