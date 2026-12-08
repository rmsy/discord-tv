#!/usr/bin/env bash
# Stop: run typecheck + tests when .ts/.tsx files changed. Exit 2 keeps Claude
# working.
#
# $CLAUDE_PROJECT_DIR is the main checkout even when the session is editing a
# worktree, so the directory comes from the hook input's cwd.
input=$(cat)
[ "$(echo "$input" | jq -r '.stop_hook_active')" = "true" ] && exit 0

cwd=$(echo "$input" | jq -r '.cwd // empty')
[ -n "$cwd" ] || cwd=$PWD
root=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0

# Nothing to run until ticket 5 has scaffolded the project and it is installed.
[ -f package.json ] && [ -d node_modules ] || exit 0

git status --porcelain | grep -qE '\.tsx?$' || exit 0

if ! out=$(pnpm -s typecheck 2>&1); then
  echo "Typecheck failed:" >&2
  echo "$out" | tail -40 >&2
  exit 2
fi
if ! out=$(pnpm -s test 2>&1); then
  echo "Tests failed:" >&2
  echo "$out" | tail -40 >&2
  exit 2
fi
exit 0
