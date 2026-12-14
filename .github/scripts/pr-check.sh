#!/usr/bin/env bash
# Checks pull request metadata against CONTRIBUTING.md.
# Inputs (env): PR_TITLE, PR_BODY, PR_BRANCH, PR_NUMBER, GH_REPO, GH_TOKEN
# Run from the repository root of the pull request's checkout.
set -uo pipefail

fail=0
err() { echo "::error::$1"; fail=1; }
warn() { echo "::warning::$1"; }

title_re='^(feat|fix|docs|refactor|chore|test)(\([a-z0-9-]+\))?!?: [a-z0-9`](.*[^.])?$'
if [[ ! $PR_TITLE =~ $title_re ]]; then
  err "Title must be '<type>: <lowercase summary without trailing period>' (got: $PR_TITLE)"
fi

issues=$(printf '%s\n' "$PR_BODY" | tr -d '\r' | grep -oE '^Closes #[0-9]+$' | grep -oE '[0-9]+' || true)
if [[ -z $issues ]]; then
  err "Body must contain at least one line 'Closes #<issue-number>'"
fi
for n in $issues; do
  state=$(gh api "repos/$GH_REPO/issues/$n" --jq 'if .pull_request then "pr" else .state end' 2>/dev/null || echo missing)
  [[ $state == open ]] || err "Closes #$n: must be an open issue (got: $state)"
done

if [[ $PR_BRANCH =~ issue-([0-9]+)-[a-z0-9-]+$ ]]; then
  grep -qx "${BASH_REMATCH[1]}" <<<"$issues" ||
    err "Branch $PR_BRANCH is for #${BASH_REMATCH[1]}, which the body does not close"
else
  err "Branch must end with issue-<number>-<slug> (got: $PR_BRANCH)"
fi

if files=$(gh api "repos/$GH_REPO/pulls/$PR_NUMBER/files" --paginate --jq '.[].filename'); then
  while IFS= read -r file; do
    case $file in
      *.ja.md) pair=${file%.ja.md}.md ;;
      *.md) pair=${file%.md}.ja.md ;;
      *) continue ;;
    esac
    [[ -e $pair ]] || continue
    grep -qxF "$pair" <<<"$files" ||
      warn "$file changed but $pair did not; English and Japanese documents change together"
  done <<<"$files"
else
  warn "Could not list the files of #$PR_NUMBER"
fi

exit $fail
