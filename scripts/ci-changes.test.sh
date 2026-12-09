#!/usr/bin/env bash
# Checks which CI jobs ci-changes.sh asks for. CI runs this before it trusts
# the answer, so a mistake there fails CI instead of skipping it.
set -euo pipefail

script=$(dirname "$0")/ci-changes.sh
failed=0

expect() {
	local want=$1 got
	shift
	got=$(if [ $# -gt 0 ]; then printf '%s\0' "$@"; fi | "$script" 2>/dev/null)
	if [ "$got" != "run=$want" ]; then
		echo "FAIL: [$*] gave $got, want run=$want" >&2
		failed=1
	fi
}

expect all
expect format README.md
expect format docs/requirements.md docs/architecture.md
expect format "docs/a name with spaces.md"
expect none CLAUDE.md docs/findings/device.md
expect none design/player.dc.html design/README.md spikes/audio/package.sh .claude/settings.json
expect format design/player.dc.html docs/requirements.md
expect all docs/deploy.md
expect all docs/deploy.md README.md
expect all README.md server/http/app.ts
expect all server/http/app.ts README.md
expect all server/testing/README.md
expect all server/testing/fixtures/device/README.md
expect all shared/README.md
expect all site/src/dev/README.md
expect all e2e/notes.md
expect all .github/workflows/ci.yml
expect all scripts/ci-changes.sh
expect all package.json
expect all README.MD
expect all design

[ "$failed" -eq 0 ] && echo "ci-changes.sh: all cases pass"
exit "$failed"
