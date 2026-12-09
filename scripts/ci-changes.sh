#!/usr/bin/env bash
# Says which CI jobs a pull request needs, from the paths it changes: one path
# per NUL-terminated record on stdin, as `git diff --name-only -z` writes them.
# Lists the paths on stderr and prints `run=all|unit|format|none` for
# $GITHUB_OUTPUT, the most that any one path needs:
#
# all: any path not named below, or no paths at all. A change skips CI only
# when every path it changes is known to be safe.
# unit: unit tests, ops/ or scripts/: lint, typecheck, unit tests and the
# build, but not end to end, which reads none of them.
# format: Markdown that the format check reads.
# none: only files that nothing in CI reads.
#
# Tested by ci-changes.test.sh, which CI runs before using this.
set -euo pipefail

levels=(none format unit all)
level=0
count=0
needs() {
	local i
	for i in "${!levels[@]}"; do
		if [ "${levels[$i]}" = "$1" ] && [ "$i" -gt "$level" ]; then level=$i; fi
	done
}
while IFS= read -r -d '' path; do
	echo "$path" >&2
	count=$((count + 1))
	case "$path" in
	# Lint and the format check skip these (.prettierignore), and no test,
	# typecheck or build reads them.
	design/* | spikes/* | .claude/* | docs/findings/* | CLAUDE.md) ;;
	# Only the unit test runner reads these. ops/validate.sh, which the unit
	# job runs, checks the deployment notes against the files in ops/.
	site/*.test.ts | site/*.test.tsx | server/*.test.ts | shared/*.test.ts) needs unit ;;
	ops/* | scripts/* | docs/deploy.md) needs unit ;;
	# Code, tests and fixtures may read Markdown beside them.
	site/* | server/* | shared/* | e2e/*) needs all ;;
	*.md) needs format ;;
	*) needs all ;;
	esac
done
[ "$count" -gt 0 ] || needs all

echo "run=${levels[$level]}"
