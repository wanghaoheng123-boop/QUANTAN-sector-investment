#!/usr/bin/env bash
#
# Land the current commit on `main` only if CI passes on that exact commit.
#
# For workflows that commit (refresh-data.yml). A push made with GITHUB_TOKEN
# does not trigger CI, so a direct push to main deploys unchecked. Instead:
#   1. push the commit to a side branch;
#   2. dispatch ci.yml there (workflow_dispatch does run under GITHUB_TOKEN);
#   3. when it succeeds, push the same SHA to main. GitHub accepts that push on
#      a protected branch because the SHA already carries its required checks.
#
# Never forces. If CI fails, or main moved meanwhile, main is untouched, the
# commit stays on the side branch, and this exits non-zero.
#
# Needs GH_TOKEN with `actions: write` and `contents: write`.
set -euo pipefail

REPO="${GITHUB_REPOSITORY:?}"
POLL="${POLL_SECONDS:-20}"
FIND_TRIES="${FIND_RUN_TRIES:-15}"
WAIT_TRIES="${WAIT_RUN_TRIES:-120}" # x 20 s = 40 min; CI takes about 5

SHA="$(git rev-parse HEAD)"
BRANCH="bot/land-${SHA:0:12}"

fail() {
  echo "::error title=Not landed on main::$1 The commit is kept on ${BRANCH}."
  exit 1
}

git push origin "HEAD:refs/heads/${BRANCH}"
gh api -X POST "repos/${REPO}/actions/workflows/ci.yml/dispatches" -f "ref=${BRANCH}"

RUN_ID=""
for ((i = 0; i < FIND_TRIES; i++)); do
  RUN_ID="$(gh api "repos/${REPO}/actions/workflows/ci.yml/runs?event=workflow_dispatch&head_sha=${SHA}" --jq '.workflow_runs[0].id // empty' || true)"
  [ -n "$RUN_ID" ] && break
  sleep "$POLL"
done
[ -n "$RUN_ID" ] || fail "CI did not start for ${SHA}."
echo "CI run: https://github.com/${REPO}/actions/runs/${RUN_ID}"

STATUS=""
CONCLUSION=""
for ((i = 0; i < WAIT_TRIES; i++)); do
  # A failed poll is retried, never read as a result.
  read -r STATUS CONCLUSION <<<"$(gh api "repos/${REPO}/actions/runs/${RUN_ID}" --jq '.status + " " + (.conclusion // "none")' || echo "unknown none")"
  [ "$STATUS" = "completed" ] && break
  sleep "$POLL"
done
[ "$STATUS" = "completed" ] || fail "CI did not finish in time (last status: ${STATUS})."
[ "$CONCLUSION" = "success" ] || fail "CI ended '${CONCLUSION}' for ${SHA}."

git push origin "${SHA}:refs/heads/main" || fail "The push to main was rejected (main moved, or its rules refused it)."
git push origin --delete "$BRANCH" || echo "::warning::Landed, but could not delete ${BRANCH}."
echo "Landed ${SHA} on main."
