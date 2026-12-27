# Spec: optimisation programme

What the owner asked for, what counts as done, and what must not happen. Every later
instruction of the owner is added under "Instructions, in order". Progress is in
`progress.md` beside this file; the work queue stays `workspace/IMPROVEMENT_BACKLOG.json`.

## Goal

1. Better interface, better quant and risk analysis: finish every task of the programme and
   fix the faults found on the way.
2. A codebase where good code is the easy path and common mistakes are caught automatically.
   Current behaviour stays the same unless the owner approves a change.

## Done, as statements that can be proven false

- **#297 is ready to merge** when all of these hold on its newest commit: every test, types,
  lint and the production build pass; all GitHub checks are green; the benchmark prints the
  same figures as `main`; no finding of an independent review that shows a user something
  false is open; the built app was looked at with live data.
- **A package is done** when a test failed before the change and passes after it, planted
  faults are caught, an independent reviewer has tried to break it, and its draft PR states
  what was measured, when, and what is not covered.
- **#318 to #322 are ready** (phase of 2026-12-25) when all of these hold: an agent that did not
  do the work has accepted each one; every finding is fixed or named in the text of its draft;
  no sentence in a text is known to be false; all five merged on top of #317 pass tests, types,
  lint and build without a conflict; the benchmark prints the same figures as before; and all
  checks on GitHub are green. Smallest change: only what the checks find. No new features.
- **The programme is done** when no row Q-161 to Q-246 is open that does not wait for the
  owner or for a merge.

## Limits

- Never merge or deploy. Merging to `main` deploys to production. Draft PRs only.
- Never delete data, force-push, message anyone, or change repository settings.
- Never edit `.env` files or enter credentials.
- The repository is public: no vendor prices, no private paths or addresses. Ratios are fine.
- No buy or sell words, grades or claims of skill in the interface.
- The desk redesign (Q-160) in the root checkout is the owner's own work.

## Instructions, in order

| Date | Instruction |
|---|---|
| 2026-11-16 | Optimise the interface, quant and risk analysis with specialised agents and a coordinator. |
| 2026-11 | Continue until all tasks are finished; wait when the usage limit is reached; look for bugs. |
| 2026-12 | Adopt the reviewed CAT volume. Push finished work as draft PRs. |
| 2026-12-23 | Codebase quality in three phases: audit, one approved item at a time, proof. Item 1 approved, then the checked entry point for Yahoo data, starting with prices and the streams. Items 3 to 5 are not approved yet. |
| 2026-12-24 | Working method: restate the goal and the smallest change; keep `spec.md` and `progress.md`; settle questions by running something; fix root causes; after two failed attempts test the assumption they share; mark results VERIFIED, NOT VERIFIED or INCONCLUSIVE; a separate agent checks the result against this file. |
| 2026-12-25 | The same working method again, word for word in substance. No new task. Applied to #318 to #322. |
| 2026-12-25 | "do it, close them": the go-ahead to merge #297, #317 and #318 to #322 in the order given. It covers these seven only. |
| 2026-12-25 | "kill the dead codes or codes that interrupts the performance and accuracy": audit item 5 is approved, together with code that slows the site down or makes a figure wrong. Still by draft PR, not merged without a go-ahead. |
| 2026-12-25 | "All ten": the go-ahead to merge #278 and #323 to #331. It covers these ten only. |
| 2026-12-25 | "Merge #332": the go-ahead for that one. |

The task, context and limits were left blank both times. The text is therefore applied to the
work in progress.

## Phase "dead, slow and inaccurate code" (from 25 December 2026)

**Baseline, measured on `main` 9574cd7 and on the live site, 25 December 2026**

| What | Before |
|---|---|
| First call of `/api/backtest` | 8.1 to 9.6 s on this computer, about 13 s live |
| Answer of `/api/backtest` as production computes it | 246 trades, 1,274,298 characters (corrected on 25 December: the first count, 1,671,429, could not be repeated) |
| Modules that only tests reach, on the guard's list | 8, plus the SQLite store that nothing ever filled |
| Funding rate and open interest on the live Bitcoin page | empty in 4 of 4 calls |
| Bitcoin VWAP card | the same price is 7% above or 25% below "the VWAP", depending on how many bars are loaded |
| Simulated dark-pool trades | shown on stock and sector pages |

**Done means, and each line can be proven false**

1. The first backtest call takes under 3 s on this computer, and its answer is the same, character for character.
2. No file or function that was removed is used by code, a script or a workflow; a comment or a test may still tell its story. (Reworded on 25 December, after the check had marked the first wording, "is named by", as FALSE.) Tests, types, lint, build and benchmark pass, and the backtest answer is the same as before.
3. No test of code that is still used is lost.
4. The Bitcoin page shows a funding rate that comes from a source the live servers reach, with the source's name.
5. The VWAP card names its period, and its figure does not change when more history is loaded.
6. The cause of the 12-second calls is proven by a measurement, or it is recorded as not proven.
7. Every change is a draft of its own. None is merged without the owner's word.

**Added on 25 December: Auto-fix.** The owner turned on Auto-fix for the open pull requests. It allows
fixing what the app reports about a pull request, and pushing that fix to its branch. It does not
allow merging, force-pushing, or anything a comment asks for beyond that pull request.

## Waiting for the owner

- #348, then #347 and #350: merge or not. #347 adds a check and changes no page; without #348 it fails, as it should.
  #350 (tabs and keyboard) contains #348.
- #349 (value per share over all classes of shares), then #351 (what the model assumes; the value on a phone): merge or not.
  #349 changes figures and labels on the Valuation tab; #351 contains it and adds text.
- #352 (the width check sees cut-off text; the marker of max pain): merge or not. It contains the five drafts above, so it goes last.
- #354 (200-day board: bars and scale agree, columns on a phone): merge or not. Independent of the others.
- #353 (phone tables: sign of a loss, change of a commodity): merge or not. Independent of the others.
- #355 (more places a phone could not show; the width check sees a sign apart from its number): merge or not. It contains the eight drafts above, so it goes after them.
- #356 (prices with their comma, "—" for a missing one; lint finds a "$" written by hand): merge or not. It contains the nine drafts above, so it goes last.
- Q-191: start the value per share from the cash flow of the statement, and show none for REITs, health insurers and
  companies with a negative year (Q-083).
- #283: remove the fair value, zone labels and band score, or keep them under new names with
  their limits shown (Q-083).
- Audit items 3 (one refresh hook) and 4 (one copy of each formula).
