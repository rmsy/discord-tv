#!/usr/bin/env bash
# PostToolUse: format the edited file with prettier; lint .ts/.tsx with eslint.
# Exit 2 sends remaining lint errors back to Claude.
#
# $CLAUDE_PROJECT_DIR is the main checkout even when the session is editing a
# worktree, so the root is taken from the edited file, not from that variable.
f=$(jq -r '.tool_input.file_path // empty')
[ -z "$f" ] || [ ! -f "$f" ] && exit 0

root=$(git -C "$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0

# Nothing to run until ticket 5 has scaffolded the project and it is installed.
[ -f package.json ] && [ -d node_modules ] || exit 0

# The design export is reference material; leave it byte-for-byte.
case "$f" in "$root"/design/*) exit 0 ;; esac

pnpm exec prettier --write --ignore-unknown --log-level warn "$f" >/dev/null 2>&1

case "$f" in
  *.ts | *.tsx)
    if ! out=$(pnpm exec eslint --fix "$f" 2>&1); then
      echo "eslint errors in $f:" >&2
      echo "$out" >&2
      exit 2
    fi
    ;;
esac
exit 0
