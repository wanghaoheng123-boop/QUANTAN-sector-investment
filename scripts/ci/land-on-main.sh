#!/usr/bin/env bash
#
# Land the current commit on `main` only if CI passes on that exact commit.
#
# For workflows that commit (refresh-data.yml). A push made with GITHUB_TOKEN
# does not trigger CI, so a direct push to main deploys unchecked. Instead:
#   1. push the commit to a side branch;
#   2. dispatch ci.yml there (GITHUB_TOKEN may start a workflow_dispatch run);
#   3. once it succeeds, record each passed job as a commit status;
#   4. push the same SHA to main.
#
# Step 3 exists for branch protection. GitHub does not count checks from a
# workflow_dispatch run toward a branch ruleset's required checks, but it does
# count commit statuses ("Troubleshooting required status checks", GitHub Docs).
# The statuses only repeat results GitHub already reported for this SHA.
#
# Never forces. If anything goes wrong main is untouched, the commit stays on
# the side branch, and this exits non-zero with an ::error.
#
# Needs GH_TOKEN with contents, actions and statuses: write.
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
gh api -X POST "repos/${REPO}/actions/workflows/ci.yml/dispatches" -f "ref=${BRANCH}" \
  || fail "CI could not be started."

# On an HTTP error `gh api` prints the error body to stdout, so an answer counts
# only when the call succeeded AND it has the expected shape.
RUN_ID=""
for ((i = 0; i < FIND_TRIES; i++)); do
  ANSWER="$(gh api "repos/${REPO}/actions/workflows/ci.yml/runs?event=workflow_dispatch&head_sha=${SHA}" \
    --jq '.workflow_runs[0].id // empty')" || ANSWER=""
  if [[ "$ANSWER" =~ ^[0-9]+$ ]]; then RUN_ID="$ANSWER"; break; fi
  sleep "$POLL"
done
[ -n "$RUN_ID" ] || fail "CI did not start for ${SHA}."
RUN_URL="https://github.com/${REPO}/actions/runs/${RUN_ID}"
echo "CI run: ${RUN_URL}"

CONCLUSION=""
for ((i = 0; i < WAIT_TRIES; i++)); do
  ANSWER="$(gh api "repos/${REPO}/actions/runs/${RUN_ID}" --jq '.status + " " + (.conclusion // "none")')" || ANSWER=""
  if [[ "$ANSWER" =~ ^completed\ ([a-z_]+)$ ]]; then CONCLUSION="${BASH_REMATCH[1]}"; break; fi
  sleep "$POLL"
done
[ -n "$CONCLUSION" ] || fail "CI did not finish in time: ${RUN_URL}."
[ "$CONCLUSION" = "success" ] || fail "CI ended '${CONCLUSION}': ${RUN_URL}."

JOBS="$(gh api "repos/${REPO}/actions/runs/${RUN_ID}/jobs?per_page=100" \
  --jq '.jobs[] | select(.conclusion == "success") | .name')" || fail "The CI job list could not be read."
while IFS= read -r JOB; do
  gh api -X POST "repos/${REPO}/statuses/${SHA}" --silent -f state=success -f "context=${JOB}" \
    -f "target_url=${RUN_URL}" -f "description=Passed in the CI run for this commit" \
    || fail "The status '${JOB}' could not be recorded."
done <<<"$JOBS"

git push origin "${SHA}:refs/heads/main" \
  || fail "The push to main was rejected (main moved, or its rules refused it)."
echo "Landed ${SHA} on main."

# Earlier refused landings are superseded: each refresh refetches everything.
git ls-remote --heads origin 'refs/heads/bot/land-*' | cut -f2 | while IFS= read -r REF; do
  git push origin --delete "$REF" || echo "::warning::Could not delete ${REF}."
done
