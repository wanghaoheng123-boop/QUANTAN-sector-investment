# Q-144 exit path: data-integrity review of `8c60d19` (PR #252, head `e1cf4b7`)

Reviewer lens: market-data engineering (data-integrity). Date: 2026-10-24 (live reads 08:35-08:45 UTC).
Scope: only `8c60d19` (`git diff 8c60d19 e1cf4b7` is empty, so the PR head is the same tree). Parent #250 is out of scope.
Method: the commit's claims were treated as hypotheses. Every probe ran against `planSave` and `matchRecordedRevisions` directly, or against the real
`scripts/fetchBacktestData.mjs` on scratch copies of the PR tree outside the worktree. No tracked file was edited; the ledger was not written.
Vendor reads were in memory only. No vendor value appears below: only counts, dates, ratios and relative sizes.

## VERDICT: APPROVE WITH FIXES

The mechanism is sound. In about 60 attack probes and 5 real-script runs, the matcher never adopted anything outside the row's field set, date, fixture version
and band, and every malformed, unreadable or surprising input failed closed. The problems are in what the commit SAYS and in how much a row is allowed to say:

1. The documented reversal ("revert that run's change to `CAT.json`") does not reverse anything. The next run re-adopts. Reproduced with the real script.
2. A row's band is unbounded, so "exactly the one recorded" is only as tight as the reviewer's pen. `[1e-6, 10]` validates and adopts +900%. Price fields are adoptable too.
3. The adoption decision is justified by evidence that cannot discriminate, and the independent evidence I could gather leans the other way. The rationale
   written into the public row ("the vendor completed that session's volume afterwards") is not established.

Required before merge: section 8. Nothing here is a code defect that would corrupt Sunday's commit; section 6.

## 1. Q1: can the matcher adopt anything other than the exact reviewed revision?

Harness: `<scratchpad>`
(`harness.mjs`, `p1.mjs` to `p4.mjs`). Synthetic bars shaped like the unit test; nothing vendor-derived.

| Probe | Result | Holds? |
|---|---|---|
| Row fires twice (forward): adopt, then a further +21% next week on the adopted bar | refused, note names the row | HOLDS |
| Row fires twice (REVERT): adopt, restore the pre-adoption `CAT.json` (`fetchedAt` back to the row's), two weeks later | **adopts again** (`accepted: 1`, 13 appended). Real script reproduces it: finding E-1 | **FAILS** |
| `fixtureFetchedAt` differs from disk | refused | HOLDS |
| Interval edges: exactly `lo`, exactly `hi` | adopted (inclusive) | HOLDS, untested (E-5) |
| Just outside either edge (1e-7) | refused | HOLDS |
| Vendor volume NaN, +/-Infinity, null, undefined, a string | refused every time ("moved up to Infinity") | HOLDS |
| Stored volume 0 or negative | refused: the signed change is NaN, so such a bar has no exit | HOLDS (fail closed; see E-8) |
| Row bound NaN, Infinity, JSON `null` | `recordedRevisionProblem` rejects | HOLDS |
| `__proto__` / `constructor` as an own key of `changes` (via `JSON.parse`, not an object literal) | "not a bar field"; `Object.prototype` unpolluted | HOLDS |
| `__proto__` as an own top-level key; inherited-property row (`Object.create(row)`) | key-set check rejects both | HOLDS |
| Key-join collision (`'reason,evidence'` as one key replacing two) | rejected, because each of the nine fields is then checked individually | HOLDS (the `join()` compare is sloppy but harmless) |
| Two restated bars, one row; two bars, two rows | refused; adopted | HOLDS |
| `missing` bar alongside a covered restatement | refused | HOLDS |
| Duplicate identical rows | adopted once (a bar matches a row; duplicates are harmless) | HOLDS |
| Two disk bars on one UTC date, one row | refused (`matched.includes`). Unreachable in real data: no committed fixture has two bars on one UTC date | HOLDS, untested (mutation survives) |
| A revision of an OLD bar (age >= 5 sessions) with a row for that date | adopted | by design; note it |
| Share class: row `BRK-B` for ticker `BRK-B` | adopted | HOLDS |
| Row `BRK.B` for ticker `BRK-B` (the script passes `BRK-B`) | refused, no note | fail closed; rows are not canonicalised through the SSOT (I6 note) |
| Universe tickers vs the row-ticker regex | 55/55 and `BTC` match; no ticker is unrepresentable | HOLDS |
| `acceptances` = `{}` or a string passed to `planSave` directly | throws `filter is not a function` (a failure, exit 1, not a quarantine). The loader's `Array.isArray` guard prevents it; that guard is untested (E-5) | latent |
| Band `[1e-6, 10]` | validates; adopts a +900% volume | **FAILS** (E-2) |
| Row naming a price field, e.g. `close: [0.5, 0.9]`, or all five fields | validates; adopts a +60% close | **FAILS** (E-2) |
| Row `close: [-1, -0.9]` | validates; adopts a -99% close | **FAILS** (E-2) |

Real-script fault injection on a scratch copy (live data, 2026-10-24), each starting from the 10-18 fixtures:

| `acceptedRevisions.json` is | Outcome |
|---|---|
| truncated JSON | `::warning` printed; CAT quarantined; 55 written; exit 2 |
| missing | same |
| `{"rows":{...}}` (not an array) | same |
| `null` | same |
| valid, but CAT's interval includes 0 | CAT quarantined; the note says "exists but does not match this revision exactly", which is wrong (it is malformed and was ignored): diagnostic only |
| the committed file | CAT adopted, 56 written, exit 0 |

So "a malformed row is ignored, and an unreadable file means no acceptances" is TRUE and fail-closed in every shape I tried.

## 2. Findings

### E-1 (HIGH, false sentence in four places; blocks merge) The documented reversal re-fires

The commit message, the PR body, and the committed row's `reason` all say: "To reverse: delete the row before the run that adopts it, **or revert that run's
change to `CAT.json`**." The commit message and the file's `about` also say "a row therefore fires at most once".

Reproduced with the real script on a scratch copy: start from the post-adoption fixtures, restore `CAT.json` to its pre-adoption content (what a `git revert` of
the bot commit does), run the fetch. Result: `::notice title=CAT recorded revision adopted::...`, exit 0, `vintage.accepted: 1`. The revert is undone on the next
Sunday. `fixtureFetchedAt` binds the row to a fixture VERSION, and a revert restores that version; "fires at most once" holds only for forward history.
(`p1.mjs` shows the same through `planSave`.)

Fix (cheap): say "revert `CAT.json` AND delete the row; this returns CAT to quarantine, since the vendor still disagrees". The unit test named "fires once"
only walks forward in time; add a revert case. Optional hardening: an `expires` date the matcher honours, so a stale row cannot come back to life.

### E-2 (MEDIUM; blocks as a cap or a reword) What a row is allowed to say is unbounded

`recordedRevisionProblem` checks `lo < hi`, 0 excluded, `lo >= -1`, `hi <= 10`. There is no width limit. The claim "adopts the vendor's bar only when the revision
is exactly the one recorded" is enforced exactly as tightly as the reviewer wrote the band.

- `[1e-6, 10]` passes and adopts +900%. The committed `[0.20, 0.24]` is +/- 9% of the 0.2184 effect. For scale, the measured null for settle noise is p99 3.9e-3
  (Q144-R2-1) and the peer maximum I measured today is 3.6e-3, so the band tolerates a further 1.5-1.8% move in the revised level, about 4-5x p99.
- Rows can name `open/high/low/close`. A price restatement is exactly the event the guard exists to catch (I4). The commit decides a VOLUME case, but the
  mechanism ships price adoption with a `[-1, 10]` range.

Fix: cap the width in the validator (for example `hi - lo <= 0.05`, justified in a comment from the measured null) and either restrict `changes` to `volume`
until a price exit is designed or require an explicit, separately reviewed `kind`. Add one test per limit. If the owner prefers not to cap, change the wording from
"exactly" to "within the recorded band" everywhere it appears.

### E-3 (HIGH for the claim made; blocks) The adoption rationale is not established, and the independent evidence leans against it

The commit says: stored figure fetched about 2.5 days after the session, "the vendor completed it afterwards", revised figure 0.97 of the trailing 20-session
median versus 0.79 stored. The row repeats it ("the later, more complete figure"). Measurements (details in section 3):

- The median-ratio argument cannot discriminate. The stored bar's ratio is 0.80 (not 0.79, see E-8) and sits at the **26th percentile** of CAT's own 250-session
  distribution (p20 = 0.78, p35 = 0.87); against Fridays only it is the 27th. A p26 day needs no explanation; the revised 0.97 is the median day. Neither value is
  anomalous, so the ratio is not evidence for either.
- The revision is CAT-specific, not a general late settle. Of the 54 other equities, the 10-09 volume from the 10-12 vintage to today moved at most 3.6e-3 (none
  above 1%). CAT moved 2.2e-1, about 60x the peer maximum. "The vendor completed it afterwards" implies a general vendor behaviour; the cross-section says it is
  not one. Price fields did not move for any of the 55.
- The only second aggregation path available (the same vendor's intraday bars summed over the regular session) disagrees with the revised figure more than with the
  stored one. Daily/intraday for CAT across 16 other sessions is 1.27 +/- 0.08 (range 1.14-1.46). On 10-09 the stored figure gives 1.51 (z = 2.9) and the revised
  figure 1.84 (**z = 6.8**). Across the 54 peers, 10-09's daily/intraday relative to each ticker's own other sessions is p5/p50/p95 = 0.80/0.92/1.06; CAT's stored
  value is 1.18 and the revised 1.44. A stable-ratio model implies a 10-09 daily volume 0.84x the stored figure and 0.69x the revised one.
- Caveats, stated because they matter: this is the same vendor (M = 1, no quorum is possible), and a late-reported block print that the intraday series never saw
  would explain a +22% daily revision with unchanged OHLC and make the revised figure the right one. So the data neither confirms nor refutes the revision. It does
  not support a sentence that asserts it.

What this means for the decision: the choice is a defensible POLICY call (follow the vendor's current vintage), because the effect is nil. The 20-day-labelled
benchmark cannot use a 10-09 bar (its forward window is unresolved), and the old value stays in git history. It is not a defensible DATA call as written.

Two honest options, owner's choice:
- A. Merge the mechanism with `rows: []`. CAT stays quarantined and Sunday is red on CAT, exactly as #250 announced. No judgement is made on thin evidence.
- B. Merge the row, with `reason` rewritten as a policy decision: adopt the vendor's current vintage; materiality nil; stored value retained in git; and the
  contrary evidence disclosed (CAT-only, 60x peers, intraday z = 6.8, same-vendor caveat). Remove "the vendor completed that session's volume afterwards" and
  "more complete" as facts. Remove the appeal to Q-102: finalization is a <= 5%, <= 5-session rule backed by cross-sectional evidence, and this is 4.4x its cap on one name.

### E-4 (MEDIUM; part of the E-3 sign-off) Governance: the first use of a "human-reviewed" exit was decided by an agent

R2-1 said "whether a volume-only revision on a price-clean bar is kept or adopted is the owner's policy call; the guard should not guess" and asked for a
"human-reviewed" acceptance. The row's `decidedBy` is "Lead engineer (Claude Code), under the owner's 2026-10-24 instruction to resolve the open issues", and the PR
says it was decided under that instruction. I cannot verify the instruction, and a blanket "resolve the open issues" is not a decision on this row. The owner
should record adopt-vs-keep on the PR after reading E-3. Note also that `main` has no required reviews or code owners (design invariant I7), so "add a row by pull request,
with a data-integrity review" in the file's `about` is a convention, not a control. The file is the only thing between the guard and a silent restatement of any
bar.

### E-5 (LOW-MEDIUM; fix in this PR if cheap) Test gaps found by my own mutation pass (table in section 7)

Survivors that are not equivalent: interval edges `>=`/`<=` (both), a zero-touching bound `[0, x]` (`lo < 0 && hi > 0`), the `matched.includes` guard, the
`accepted.length > 0` log condition, and three loader mutations: `.rows` read as `.row` (silently disables every acceptance), the `Array.isArray` guard removed
(turns a bad file into exit 1 instead of a quarantine, discarding the 55 clean refreshes, the amplifier the exit-code split exists to prevent), and the warning
removed. The loader is covered only by a source-text regex, and `fetchBacktestData.mjs` cannot be imported by a test. Move the load into a small exported function
(`loadAcceptedRevisions(file)`) and test it on a temp file for truncated, missing, `null`, non-array and valid. The same "pin it with a test that executes it" lesson as
Q144-R3-1.

### E-6 (LOW; carrier) `assessRefresh` now exports raw vendor values

`restatedBars: d.restated` is new in this commit (zero occurrences in the parent). Each entry carries `was` and `now`, the raw stored and vendor values (verified:
`JSON.stringify(verdict)` contains `"was":` and `"now":`). Nothing prints it today (grepped `scripts/lib` and `fetchBacktestData.mjs`; no `console.*` in either lib file
touches the verdict). A single `console.log(verdict)` or `JSON.stringify(plan)` would publish vendor values into a public workflow log (I8). Strip `was`/`now` from
what `assessRefresh` returns, or pass only `{key, fields, signedChanges}`. The JSDoc already types it that way, so this makes the code match the declared shape.

### E-7 (LOW) The adoption leaves no durable marker

`vintage` is recomputed on every write. Run 2 on run 1's output wrote CAT with `restated: 0, accepted: 0`, so `vintage.accepted: 1` lasts until the next write, one week or
one re-dispatch. The surviving record is the bot's generic commit message, a 90-day Actions log notice, and the row. Nothing in `CAT.json` says that bar was adopted
from a +21.84% revision. Carry an `adopted: [{date, fields}]` list forward across writes, or accept that git history is the bitemporal store (design invariant I4 is
ASPIRATIONAL, so this is not a regression). The notice also prints the row's bounds, not the measured change, so a log reader cannot see where in the band the
revision fell.

### E-8 (LOW) Small inaccuracies

- "about 2.5 days after the Friday session": 2.21 days after the 20:00 UTC close, 2.48 days after the 13:30 UTC bar stamp. (The re-gate's "3.5 days" is wrong too.)
- "the stored one 0.79": measured 0.7995, which rounds to 0.80. "0.97" measured 0.9741. Fine.
- "~50x the p99": 0.2184 / 3.9e-3 = 56x; conservative.
- A malformed row for a ticker produces "exists but does not match this revision exactly". It is malformed and ignored; say so.
- A bar with stored volume 0 has no exit (signed change undefined). 0 of 72,941 bars today; note it in the file's `about`.
- `"BTC for nine weeks (fixed in #250)"`: the BTC transition passes in every live dry run I made, but no scheduled run has confirmed it; the PR's own "Q-144 stays open until a scheduled run is observed green" is the right framing.

## 3. Q2 measurements (all in memory; ratios only)

Scripts: `.../scratchpad/rev/live1.mjs` to `live4.mjs`.

| Measurement | Result |
|---|---|
| CAT bars differing from the 10-12 vintage today | 1 of 1293: 2026-10-09, volume only, signed change **+0.2184** (0.218371); open/high/low/close identical |
| Stability | the R2 re-gate read 2.2e-1 on 10-18 at 03:20 and 07:24 UTC; today reads the same: stable for at least 6 days |
| Stored / revised volume as a multiple of the trailing 20-session median | 0.7995 / 0.9741 |
| Stored value's percentile in CAT's own 250-session ratio distribution | 26th (Fridays only: 27th); revised: 50th (53rd) |
| Elapsed from session close to the stored fetch | 52.97 h = 2.21 days (2.48 days from the 13:30 stamp) |
| 54 peers, 10-09 volume, 10-12 vintage to now: |change| p50 / p90 / max | 0 / 1.5e-3 / 3.6e-3; none above 1%; no peer price field moved |
| CAT vs the peer maximum | 0.2184 / 3.6e-3 = about 60x |
| CAT daily/intraday (regular session), 16 other sessions | mean 1.265, sd 0.084, range 1.14-1.46 (5m, 15m and 1h aggregations agree to the digit) |
| CAT 10-09 stored / revised against that | 1.51 (z = 2.9) / 1.84 (z = 6.8) |
| Peer 10-09 daily/intraday relative to own other sessions, p5/p50/p95 (n = 54) | 0.80 / 0.92 / 1.06; CAT stored 1.18, revised 1.44 |
| 10-09 intraday session sum vs CAT's median session | 0.60 (a genuinely quiet day; 78 five-minute bars, none missing, no zero bars) |
| Intraday high/low vs daily high/low | identical to 5 decimals on 10-09 (prices genuinely unchanged) |

Reading: price-clean, CAT-only, stable for a week, +22% against a peer maximum of +0.36%, and not corroborated by the intraday aggregation. No second vendor was
reachable, so a quorum (N-of-M) is not available; this is a policy decision under M = 1.

## 4. Q3: the commit message and PR body, sentence by sentence

| Sentence | Verdict |
|---|---|
| "BTC for nine weeks, and CAT since the 2026-10-18 run" | TRUE (nine scheduled runs 08-23 to 10-18, per the round-3 re-gate; run `39178415183` quarantined CAT) |
| "+21.84% revision of the 2026-10-09 volume with open/high/low/close unchanged" | TRUE (0.218371; prices identical) |
| "Widening the 5% cap was rejected: ~50x the p99 of 605 measured tail revisions" | TRUE, understated (56x; and 60x the peer maximum today) |
| "same ticker and bar date, and the fixture on disk is the version the reviewer saw" | TRUE (`CAT.json` `fetchedAt` = the row's) |
| "Adopting rewrites the fixture with a new `fetchedAt`, so a row fires at most once" | **FALSE under revert** (E-1); true only for forward history |
| "the moved fields are exactly the row's fields; each signed change inside the interval, which must exclude 0" | TRUE (and the interval is otherwise unbounded, E-2) |
| "nothing is missing, and every restated bar is covered by a row" | TRUE |
| "Rows hold no vendor values (I8)" | TRUE (section 5) |
| "a malformed row is ignored, and an unreadable file means no acceptances" | TRUE, reproduced five ways with the real script |
| "The fixture's vintage now counts `accepted`" | TRUE, and lasts one write (E-7) |
| "stored figure was fetched about 2.5 days after the session and the vendor completed it afterwards" | first half: 2.2 d from the close (E-8). Second half: **NOT ESTABLISHED** (E-3) |
| "revised figure is 0.97 of the trailing 20-session median, the stored one 0.79" | TRUE to rounding (0.97 / 0.80); does not discriminate (E-3) |
| "To reverse: delete the row before the run that adopts it, or revert that run's change to `CAT.json`" | **second half FALSE** (E-1) |
| "Run 1: 56 written, 0 quarantined, exit 0; CAT adopts with one dated notice; BTC's partial tail superseded" | TRUE, reproduced today (`Success: 56 | Quarantined: 0 | Failed: 0`, one CAT notice, one BTC superseded notice) |
| "Run 2 on that output: CAT clean, the row inert, exit 0" | TRUE, reproduced |
| "verify-data-integrity: 0 hard failures, the same 2 warnings as main" | TRUE (56 files, 73,503 rows; NFLX 2022-04-20, UNH 2025-04-17). `validate-data-samples` and `verify-btc-ohlc-sample` also pass |
| "15 one-line mutations: 14 killed, 1 equivalent" | TRUE as far as I can tell for that set, but it is a thin sample: my 31 applied mutations of the same code found 5 more non-equivalent survivors in the matcher/validator and 3 in the loader (section 7) |
| PR: "12 malformed-row cases" | 12 `it.each` cases plus a separate missing-key case; fine |
| PR: "this was decided under the owner's 2026-10-24 instruction" | unverifiable from the repo; see E-4 |
| PR: "if it has not cleared before Sunday's run (22:00 UTC), that run will be red on CAT, as #250 said" | TRUE (reproduced: unmerged tree gives `QUARANTINED: CAT`, exit 2) |

## 5. Q4: I8 (vendor values in the file, logs or tests)

- `acceptedRevisions.json`: dates, field names, bounds `0.2` / `0.24`, and prose ratios (+21.84%, 0.97, 0.79). Relative sizes only. CLEAN.
- I took the last 12 CAT bars (all five fields, stored and revised, as strings) and searched the whole commit diff: 0 occurrences. The test uses synthetic round numbers
  (1,000,000 and the derived 1,218,400, which is asserted ABSENT from the log).
- Logs: I scanned the numeric tokens of the real-script logs (run 1, run 2, five fault-injection runs): counts, dates, `5.2e-2`, `2.2e-1`, `0.2`, `0.24`. CLEAN.
- The carrier in E-6 is the one live risk: `restatedBars` holds raw `was`/`now`, unprinted today.
- The unreadable-file warning embeds the OS error text (a runner path, or a JSON snippet position). Harmless here because the file holds no vendor values.

## 6. Q5: can Sunday's unattended run (`cron 0 22 * * 0`) commit something wrong?

The workflow commits `scripts/backtestData/` after a freshness gate only. It runs no tests, no integrity script, no benchmark (design invariant I7), so planSave is the
whole control. What I ran, on a scratch copy of the PR tree with live data:

- Run 1: 56 written, exit 0. CAT: +9 bars, one in-place change (10-09 volume only), vintage `{appended 9, restated 1, accepted 1}`. 15 other files changed a single volume
  (the Q-102 finalization, <= 5%); BTC changed only its legacy partial bar. No bar was lost anywhere.
- `verify-data-integrity`: 0 hard failures, 2 known warnings. `validate-data-samples`, `verify-btc-ohlc-sample`: pass.
- `npm run benchmark` on the refreshed fixtures (exit 0): 3,569 BUY signals, edge over base +1.43pp, deflated Sharpe 0.3553 at n_eff 123. The edge floor (0.0) and the
  structural floors hold. (The 10-18 re-gate did not run this.) A 10-09 bar cannot enter a 20-day label, so CAT's choice has no benchmark effect.
- Readers of `vintage`: none outside the writer and its tests (grepped the repo). The new `accepted` field and the non-zero `restated` break nothing.
- The band holds for tomorrow: the revision has read +21.84% since 10-18, inside `[0.20, 0.24]`. If the vendor moves it, CAT refuses and the run is red, as before.
- The `quarantined` output the freshness step needs is written by the script before exit 2 (checked).

Things that could go wrong, none new: a further vendor revision (refused, red); the adopted value being wrong in the E-3 sense (low materiality, retained in git); the
revert trap in E-1 (only if someone reverts without deleting the row). Nothing in this commit lets Sunday commit a bar outside the row's band, a second restated bar,
a missing bar, or an unreadable-file adoption.

## 7. Mutation pass (own set; target string asserted to occur exactly once; `__tests__/data/` + two related suites, 5.3 s each)

Killed (21): missing guard, `fixtureFetchedAt` binding, zero-exclusion removed, `[-1,10]` cap removed and loosened to 1000, ticker filter, validator filter, both
field-set checks together, date check, bar-field check, exact-key check, ISO check, `decision` check, accepted count, notice, `verdict.ok` guard, `restatedBars`,
loader filename, loader path, `acceptances` argument dropped.

Survived:
- Equivalent (redundant pairs / unreachable): field-count check alone, `bar.fields.every` alone (each is covered by the other); `Number.isFinite(c)` (NaN fails the
  comparison anyway); `restatedBars.length === 0` (the caller only reaches it when something is restated or missing).
- Real gaps: `c >= lo` to `c > lo`; `c <= hi` to `c < hi`; `lo <= 0 && hi >= 0` to `lo < 0 && hi > 0` (a `[0, x]` interval validates); `matched.includes(row)`
  (unreachable on real data); `|| accepted.length > 0` dropped from the summary-line condition; loader `.rows` to `.row`; loader `Array.isArray` removed; loader warning removed.
- Not applied (string occurred twice): note-flag and `signedChange` abs mutations; skipped.

## 8. VERDICT: APPROVE WITH FIXES

Required before merge:

1. Correct the reversal instruction everywhere it appears (the row's `reason`, the file's `about`, the commit/PR text): reversing needs "revert `CAT.json` AND delete the
   row" and returns CAT to quarantine; "fires at most once" must say "once per fixture version". Add a test that restores the pre-adoption fixture and shows the
   row re-fires (so the documented behaviour is executable), or add an `expires` date. (E-1)
2. Bound what a row can express: a width cap in `recordedRevisionProblem` justified from the measured null, and either `volume` only or an explicit price-field
   policy, each with a refusing test. If the owner declines the cap, change "exactly" to "within the recorded band" in the commit, PR, `about` and docblock. (E-2)
3. Resolve the CAT decision on its real evidence: the owner chooses A (ship with `rows: []`) or B (ship the row with a rewritten `reason` that states a policy
   decision, drops "the vendor completed ... more complete" and the Q-102 appeal as facts, and discloses the contrary evidence from section 3). The owner's choice is
   recorded on the PR, and `decidedBy` names who decided. (E-3, E-4)

Recommended in the same PR, not blocking: loader extracted and tested on a temp file, edge/zero-touching/duplicate-date tests (E-5); strip `was`/`now` from
`restatedBars` (E-6); carry the adoption record across writes (E-7); the E-8 wording fixes and a better "malformed" note; a CODEOWNERS entry for
`scripts/lib/acceptedRevisions.json` once Q-097 lands.

Verified clean: no vendor value in the diff, the file, the tests or any log; every unreadable or malformed input fails closed; Sunday's refresh with this
commit passes the integrity scripts and the benchmark gates.

---

# Round 2: PR #252 at `610bd6a` (commit `e1cf4b7` plus the fix commit)

Date: 2026-10-24, probe clock 16:30-16:50 UTC (Sunday's scheduled run is about 29 hours out). Scope: `git diff e1cf4b7 610bd6a`
(six files: new `scripts/lib/recordedRevisions.mjs`, `planSave.mjs`, `dataVintage.mjs`, `fetchBacktestData.mjs`, the row file, the tests), the new commit
message, and the rewritten PR body (`gh pr view 252`). Same rules as round 1: no tracked file edited, no ledger written, real script only on scratch copies
(`.../scratchpad/revrun2/`), vendor reads in memory, ratios and counts only.

## R2.0 Verdict on the six items

| Item | Status at `610bd6a` | Evidence |
|---|---|---|
| E-1 reversal re-fires | **CLOSED** (text and bound). The re-fire itself still exists, now documented and time-limited | Real script, three cases from the post-adoption fixtures with `CAT.json` restored to its pre-adoption content: revert only, before expiry: **re-adopts** (documented). Revert AND delete the row: CAT quarantined, exit 2 (the reversal works). Revert with the row past `expires`: quarantined, exit 2, refusal says "A recorded row for CAT has expired and was ignored." Boundary at `nowMs`: `expires - 1 ms` adopts, `expires` refuses. Unit test "a revert restores the fixture version ... until it expires" kills the expiry mutations |
| E-2 unbounded band, price fields | **CLOSED** | `[1e-6, 10]` and every price field (`open/high/low/close`, alone or beside volume) now refused; width cap 0.05 with a 1e-12 float tolerance, `[0.2, 0.25]` and `[0.5, 0.55]` pass, `[0.2, 0.2501]` fails. 45 of 53 mutations killed (§R2.3), including every width, zero-touching and price-field one |
| E-3 rationale | **CLOSED** | The row's `reason` is now a policy statement, not a finding; "the vendor completed it afterwards", "more complete" and the Q-102 appeal are gone; the contrary evidence is disclosed and its numbers match my measurements (see §R2.2). The "2.5 days" and "0.79" phrases are gone from the row, tests and module |
| E-4 owner decision | **NOT VERIFIABLE FROM THE REPO: open as a merge-time item** (this is a TIGHTENING of round 1, see below) | `decidedBy` now reads "Owner (wanghaoheng123-boop), 2026-10-24, choosing adoption as policy ...". PR #252 has no review, no approval and no owner comment (`gh pr view 252`: `reviews: []`; the only comment is Vercel's). Every commit is authored under the same GitHub identity the owner uses, so authorship cannot tell an owner decision from an agent's. The decision was relayed to me by the coordinating agent; an agent's message is not the owner's approval, so I have not credited it. See blocker 1. Tightening, stated plainly: round 1 item 3 asked that "the owner's choice is recorded on the PR", and the PR body now records it in text, so the requirement is met as written. I am asking for more: the owner's own action, because the agent and the owner commit under one identity and the text therefore proves nothing about who decided. The fixer did not miss anything they were asked for; I am raising the bar for the reason above |
| E-5 tests | **CLOSED** | Loader extracted as `loadRecordedRevisions` and tested on truncated, `null`, non-array, misspelled and missing files (all four loader mutations killed); inclusive ends, zero-touching, two bars on one date, no-new-bar summary line, malformed and expired notes all killed |
| E-6 raw values in the verdict | **CLOSED** (one nuance) | `assessRefresh.restatedBars` keys: `fields, key, maxRelativeChange, signedChanges`; `JSON.stringify(verdict)` has no `"was"`/`"now"`; mutation N25 killed. Nuance: the exported `diffSeries` still returns `was`/`now`. "Stay inside diffSeries" is true of `assessRefresh` only; fine today: a repo-wide `grep -rn diffSeries` finds one caller outside tests, `assessRefresh` (`dataVintage.mjs:279`) |
| E-7 durable record | **CLOSED** | Real script: run 1 writes `adoptedRevisions: [{date, fields:["volume"], relativeChange:{volume:0.2184}, decidedAt, adoptedAt}]` and the notice prints `volume +21.84% (band [0.2, 0.24])`; run 2 on that output rewrites CAT with `vintage {restated 0, accepted 0}` and the same record carried unchanged. Only CAT has the key. Mutations N22/N22b/N22c killed |
| E-8 wording | **MOSTLY CLOSED** | PR says "56x", no longer "2.5 days"/"0.79"; "malformed" now named as malformed; BTC "confirmed only once a scheduled run passes". Not done: a stored volume of 0 still has no exit and the file's `about` does not say so (0 of 73,504 bars today). Not fixable by editing: commit `e1cf4b7`'s message still carries the false sentences (blocker 2) |

## R2.1 Real-script reproduction on `610bd6a` (live data, scratch copy of the PR tree, fixtures = the 2026-10-18 vintage)

- Run 1: `Success: 56 | Quarantined: 0 | Failed: 0`, exit 0. CAT: `::notice title=CAT recorded revision adopted::2026-10-09 volume +21.84% (band [0.2, 0.24]), adopted under the row decided 2026-10-24`;
  `[CAT] +9 new bar(s), 1 restated (adopted under a recorded acceptance)`; exactly one bar changed in place (volume of 2026-10-09); BTC's legacy partial bar superseded.
- Run 2 on run 1's output: 56 written, exit 0, no CAT notice, record carried.
- On the run-1 fixtures: `verify-data-integrity` 56 files / 73,504 rows, 0 hard failures, the same 2 warnings (NFLX 2022-04-20, UNH 2025-04-17); `validate:data` and
  `verify-btc-ohlc-sample` pass; `npm run benchmark` exit 0 (edge +1.43pp over base; deflated Sharpe 0.3553 at n_eff 123, nTrials 46; the 0.0pp edge floor and the structural floors hold);
  full vitest in the scratch archive: 2827 tests passed, 0 failed. (3 architecture files could not load because the scratch archive is not a git repository and they call
  `git ls-files`; CI ran them: all ten checks on `610bd6a` are green, `gh pr checks 252`.)
- Nothing reads the new `adoptedRevisions` key or `vintage.accepted`: the benchmark, the loader and the integrity scripts all passed on the adopted fixture.
- I8: every numeric token in all seven logs of this round is a count, a date, `5.2e-2`/`2.2e-1`/`21.84`, or a band bound. None of CAT's last 12 bars (all five fields, stored and
  revised; 103 distinct values) appears anywhere in `git diff ed725ef 610bd6a`, and none appears in this report file either (checked after the last edit).
- Fault injection from round 1 (truncated / missing / non-array / null file; interval containing 0): I did not re-run it through the real script. The loader moved into a module with two small
  changes (`?.rows`, and the error text is coerced with `instanceof Error`), and each of those shapes is now a unit test whose mutations (§R2.3) are killed.

## R2.2 The disclosed contrary evidence matches my measurements

"about 60x the largest same-day volume move among the 54 other equities": 0.2184 / 3.6e-3 = 60. "z = 2.9 for the stored figure, 6.8 for the revised one": my 5m, 15m and 1h
aggregations agree and give z = 2.9 and 6.8 against 16 other sessions. "A late-reported block print would explain the revision; the data neither confirms nor refutes it" is
the claim I recommended. "Materiality: nil for the benchmark today (a 2026-10-09 bar cannot yet enter a 20-day label)": true today; after the first week of November the bar enters
labels and volume windows, so "nil" is a statement about the next few refreshes, and the word "today" in the row is doing real work. "The stored figure stays in git history": true (`8d5a6b6`).

## R2.3 Mutation pass against `610bd6a` (53 mutations, each target asserted to occur once; `__tests__/data/` plus two related suites)

Killed 45, among them: both band ends, all three zero-touching variants, the width cap removed / loosened to 0.5 / tolerance removed / tolerance loosened to 1e-3, all price fields
allowed, inherited keys (`hasOwn` to `in`), key count, expiry removed / `<=` / inverted / compared against `decidedAt`, lifetime removed / `>= 0` / 310 days, `lo < -1` removed,
all three note branches but one, the four loader mutations, carry-forward removed / not an array / not written, notice precision and band, `adoptedAt`, the summary-line condition,
`nowMs` not passed, unstripped `restatedBars`, `verdict.ok` guard, fetch-script wiring and file name.

Survived 8: four equivalent (width `>` vs `>=` under the tolerance, as the commit says; the field-count and `every` checks each alone, redundant with each other; `Number.isFinite(c)`)
and four small real gaps:
- lifetime `<=` to `<` (a row of exactly 31 days is untested);
- the `ISO_DATE` / `Date.parse` check on `decidedAt` and `expires` (a non-ISO format such as `11/08/2026` is not exercised; the lifetime comparison catches only the unparseable);
- the no-row note guard: without `if (forTicker.length === 0) return null`, every quarantined ticker with no row is told "A recorded row for X has expired and was ignored" (a false
  message; nothing asserts the no-row refusal text beyond `moved up to 2.2e-1`);
- the 4-decimal rounding of `relativeChange`.

The commit's "26 mutations: 24 killed at once; width-cap boundary equivalent" is consistent with this.

## R2.4 New findings (all LOW; none blocks)

- **R2-1 forward-dated `decidedAt` defeats the lifetime cap.** The cap bounds `expires - decidedAt`, not the time from now. `decidedAt: 2027-06-01, expires: 2027-06-30` validates and adopts on
  2026-10-25 (reproduced, `p5.mjs`). A backdated `decidedAt` only shortens a row, so the hole is forward dating only. Fix: the matcher requires `Date.parse(decidedAt) <= nowMs`.
- **R2-2** `Date.parse('2026-02-31')` is accepted by V8 (it reads as 3 March). Harmless; a round-trip check (`new Date(x).toISOString().slice(0, 10) === x`) would close it.
- **R2-3** `adoptedRevisions` is carried from the fixture on disk without validation (`[{"vendorValue":123456}]` is carried verbatim; a string or object is dropped). The fixture is
  the repository's own file, so this is not an attack path, but "no vendor values" is then true of what this code writes and not of what it forwards. Carry only entries of the written shape.
- **R2-4** A band may reach -100% (`[-1, -0.95]` validates and adopts a vendor volume of 0, signed change exactly -1) and has no upper bound on its position (`[9.99, 10.04]`
  is +999%). A reviewed row, so a judgement and not a hole; worth one sentence in `about`.
- **R2-5** Rows are never removed after they expire; they are inert, and the committed-file test would still validate them. Delete expired rows in the PR that adds the next one.

## R2.5 The commit message and PR body, sentence by sentence

Commit `610bd6a`:
- "A row now carries `expires`, at most 31 days after it was decided, after which it is ignored": TRUE (but see R2-1). "once per fixture version", the reversal wording, "Tests show a restored fixture re-firing before expiry and refused after": TRUE.
- "Rows may now adopt VOLUME only ... a band is at most 0.05 wide (about 13x the measured p99 ... 3.9e-3 ...), excluding 0": TRUE (0.05 / 3.9e-3 = 12.8). "The [1e-6, 10] band and a price row the review used are now refused": TRUE.
- "The owner was shown that evidence and chose adoption as policy": NOT VERIFIABLE from the repo (E-4).
- "The row's reason now says so, discloses the contrary evidence, and names the owner as the decider": TRUE as a description of the file.
- E-5 list (loader, tested shapes, inclusive ends, band touching 0, two bars on one date, summary line, malformed/expired named): TRUE, each killed by mutation.
- E-6 "the raw stored and vendor values stay inside diffSeries": TRUE only of `assessRefresh`; `diffSeries` (exported) still returns them (nuance above).
- E-7 record fields and "the notice prints the measured change as well as the band": TRUE, reproduced.
- "Run 1: 56 written, exit 0; CAT adopts `+21.84% (band [0.2, 0.24])`. Run 2: CAT clean, the record carried, exit 0. verify-data-integrity: 0 hard failures, 2 known warnings": TRUE, all reproduced.
- "26 one-line mutations ... 24 killed at once; the inherited-key case ... killed; `>` / `>=` equivalent": TRUE as far as my own set shows (§R2.3).

PR body:
- Why: "BTC ... #250 addresses it, and that is confirmed only once a scheduled run passes", "frozen since the 2026-10-18 run", "about 56x the p99 of 605": TRUE.
- What this does (volume only; same ticker and date; band at most 0.05, excluding 0, ends included; version; not expired, at most 31 days; nothing missing; every restated bar covered): TRUE. "Fires once per fixture version ... Restoring the old fixture would let it fire again until it expires": TRUE, reproduced.
- "Malformed input fails closed ... named as such in the refusal": TRUE. "`assessRefresh` no longer returns raw stored or vendor values": TRUE. "Adoptions leave a record": TRUE.
- "The owner chose to adopt ... as a policy": NOT VERIFIABLE from the repo (E-4). The contrary-evidence bullets, "Materiality: nil for the benchmark today", "stays in git history", "The row expires 2026-11-08": TRUE.
- "To reverse: before adoption, delete the row; after adoption, revert ... AND delete the row. CAT then returns to quarantine": TRUE, reproduced (exit 2, `QUARANTINED: CAT`).
- Verification and Tests bullets: TRUE. "Full suite 194 files / 2854 tests; eslint and tsc clean": CI is green on `610bd6a`; my scratch run counts 2827 passing plus the 3 git-dependent files.
- Reviews: "E-1, E-2, E-3, E-4 and the recommended E-5, E-6 and E-7 are done in 610bd6a": TRUE for E-1/2/3/5/6/7; E-4 is done in the file's text only. "the E-8 wording is corrected here": TRUE except the stored-volume-0 note.
- The row's `evidence` and the module docblock cite `reviews/q144-exit-path-data-integrity-2026-10-24.md`. That file is untracked today; if it is not in the PR, two citations dangle.

## R2.6 Can Sunday's run (22:00 UTC) commit something wrong with this head?

No new way. The vendor still reads +21.84% (inside `[0.20, 0.24]`; stable since 10-18); the row is valid through 2026-11-07; CAT.json on `main` must still be the 10-12 vintage when the bot runs
(checked on `origin/main` = `ed725ef` after a fetch: `CAT.json` `fetchedAt` is `2026-10-12T00:57:59.894Z`, 1293 rows, no `adoptedRevisions`, equal to the row's `fixtureFetchedAt`; if it ever differs, the row simply does not match and CAT stays quarantined). If the vendor moves the bar outside the band or revises another field, CAT is refused and the run is red, as announced. If the PR
is not merged before the run, the run is red on CAT exactly as #250 said and the row can fire the week after (the row survives until 11-08). The workflow still runs no tests after the fetch
(design invariant I7); the control is the refusal logic, which this round did not weaken.

## R2.7 VERDICT: APPROVE WITH FIXES

The code is approved: every required finding that a change to the code could close is closed, and I found no way for the new head to adopt outside the row's field, ticker, date,
version, band and expiry. What remains is not code.

Remaining merge blockers (none requires a code change):

1. **E-4: the owner's decision must be visible where the repo can hold it.** A comment or approving review by the owner on PR #252 (one line: "adopt CAT 2026-10-09 volume as policy; I
   saw the E-3 evidence"), or the owner merging it. Until then `decidedBy: "Owner ..."` is an attestation in a public file that nothing supports. If the owner is not available before
   Sunday, do not merge: the cost is one more announced red run on CAT.
2. **Set the squash message from the PR body, not from the commits.** The repository setting is `squash_merge_commit_message: COMMIT_MESSAGES` (title `COMMIT_OR_PR_TITLE`; merge commit and rebase merge are also enabled, and both carry commit messages), so a default squash concatenates both commits' messages. #250's squash body (`ed725ef`) was hand-written, so this is the same step, not a new one. `e1cf4b7`'s message still says "a row fires at most once", "the vendor completed it afterwards", "~50x", "2.5 days",
   "0.79" and "or revert that run's change to CAT.json", which are the sentences round 1 found false. Left as is, they enter `main`'s history permanently.
3. **Commit `reviews/q144-exit-path-data-integrity-2026-10-24.md` in the PR** (or change the two citations), so the row's `evidence` and the docblock do not point at a file `main` lacks.

Recommended, not blocking: R2-1 (`decidedAt <= nowMs`, a three-line change and one test) before the next row is ever added; the four mutation gaps in §R2.3; R2-2 to R2-5; a one-line
note in `about` that a stored volume of 0 has no exit.
