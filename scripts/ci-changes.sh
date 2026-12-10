#!/usr/bin/env bash
# Says which CI jobs a pull request needs, from the paths it changes: one path
# per NUL-terminated record on stdin, as `git diff --name-only -z` writes them.
# Lists the paths on stderr and prints `run=all|unit|deploy|format|none` for
# $GITHUB_OUTPUT, the most that any one path needs:
#
# all: any path not named below, or no paths at all. A change skips CI only
# when every path it changes is known to be safe.
# unit: unit tests or scripts/: lint, typecheck, unit tests, the build and
# the check of the deployment files, but not end to end, which reads none of
# them.
# deploy: ops/ or docs/deploy.md: the check of the deployment files and the
# format check, which are all that read them.
# format: Markdown anywhere else: the format check and, like every change,
# the check for personal paths in the Changed files job. Nothing else in CI
# reads it.
# none: only files that no job after Changed files reads.
#
# Tested by ci-changes.test.sh, which CI runs before using this.
set -euo pipefail

levels=(none format deploy unit all)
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
	# Only the unit test runner reads these.
	site/*.test.ts | site/*.test.tsx | server/*.test.ts | shared/*.test.ts) needs unit ;;
	# The Changed files job runs ci-changes.sh and its test itself. The
	# scripts here keep the unit job until it is shown that nothing else in
	# CI reads them.
	scripts/*) needs unit ;;
	# Only ops/validate.sh reads these, besides the format check: it checks
	# the deployment notes against the files in ops/.
	ops/* | docs/deploy.md) needs deploy ;;
	# Vite copies everything here into the site as it is.
	site/public/*) needs all ;;
	# Markdown beside code too: code there names it only in comments. The
	# glob in site/src/pageNames.test.ts lists it but never loads it, and
	# matches pages and scripts only.
	*.md) needs format ;;
	*) needs all ;;
	esac
done
[ "$count" -gt 0 ] || needs all

echo "run=${levels[$level]}"
