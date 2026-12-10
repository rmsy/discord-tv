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
expect deploy docs/deploy.md
expect deploy docs/deploy.md README.md
expect deploy README.md docs/deploy.md
expect deploy docs/deploy.md docs/runbook.md
expect deploy ops/Caddyfile ops/validate.sh
expect deploy ops/Caddyfile design/README.md CLAUDE.md
expect deploy ops/sub/file
expect deploy ops/start-server.sh docs/runbook.md
expect unit scripts/issue-start.sh docs/deploy.md
expect unit ops/validate.sh scripts/ci-changes.sh
expect unit docs/deploy.md server/core/tuners.test.ts
expect all ops/Caddyfile server/http/app.ts
expect all docs/deploy.md e2e/watch.spec.ts
expect all README.md server/http/app.ts
expect all server/http/app.ts README.md
expect format server/testing/README.md
expect format server/testing/fixtures/device/README.md
expect format shared/README.md
expect format site/src/dev/README.md site/src/video/dev/README.md
expect format e2e/notes.md
expect all site/public/notes.md
expect format server/README.md docs/runbook.md
expect unit server/README.md server/core/tuners.test.ts
expect all server/testing/README.md server/testing/harness.ts
expect all server/testing/fixtures/device/README.md server/testing/fixtures/device/lineup.json
expect all .github/workflows/ci.yml
expect unit scripts/ci-changes.sh
expect unit server/core/tuners.test.ts
expect unit site/src/player/PlayerChrome.test.tsx shared/fixtures/fixtures.test.ts
expect unit server/http/app.test.ts docs/requirements.md design/README.md
expect all server/http/app.test.ts server/http/app.ts
expect all server/core/tuners.ts server/core/tuners.test.ts
expect all server/testing/harness.ts
expect all e2e/watch.spec.ts
expect all e2e/helpers/harness.spec.ts
expect all e2e/helpers/thing.test.ts
expect all site/src/x.test.ts.snap
expect all shared/x.test.tsx
expect all opsx/a.sh
expect all docs/deploy.mdx
expect format docs/deploy/notes.md
expect all package.json
expect all README.MD
expect all design

[ "$failed" -eq 0 ] && echo "ci-changes.sh: all cases pass"
exit "$failed"
