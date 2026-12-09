#!/usr/bin/env bash
# Says which CI jobs a pull request needs, from the paths it changes: one path
# per NUL-terminated record on stdin, as `git diff --name-only -z` writes them.
# Lists the paths on stderr and prints `run=all|format|none` for
# $GITHUB_OUTPUT:
#
# all: any path not named below, or no paths at all. A change skips CI only
# when every path it changes is known to be safe.
# format: Markdown that the format check reads, and nothing else that CI reads.
# none: only files that nothing in CI reads.
#
# Tested by ci-changes.test.sh, which CI runs before using this.
set -euo pipefail

run=none
count=0
while IFS= read -r -d '' path; do
	echo "$path" >&2
	count=$((count + 1))
	case "$path" in
	# Lint and the format check skip these (.prettierignore), and no test,
	# typecheck or build reads them.
	design/* | spikes/* | .claude/* | docs/findings/* | CLAUDE.md) ;;
	# ops/validate.sh checks these notes against the deployment files, and
	# code, tests and fixtures may read Markdown beside them.
	docs/deploy.md | site/* | server/* | shared/* | e2e/*) run=all ;;
	*.md) [ "$run" = all ] || run=format ;;
	*) run=all ;;
	esac
done
[ "$count" -gt 0 ] || run=all

echo "run=$run"
