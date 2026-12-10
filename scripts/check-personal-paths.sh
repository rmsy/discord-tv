#!/usr/bin/env bash
# Fails if any Markdown file, or any file in ops/, names a real user's home
# folder. A path to one is written /Users/YOUR_USER. Reads files only, so CI
# runs it on every change, Markdown included, before anything else.
set -euo pipefail
cd "$(dirname "$0")/.."

# --untracked so that a note not yet added is checked too.
matches=$(git grep -n --untracked /Users/ -- '*.md' 'ops/*') || [ $? -eq 1 ]
real=$(grep -v /Users/YOUR_USER <<<"$matches") || true
if [ -n "$real" ]; then
	echo "$real" >&2
	echo "FAIL  a path names a real user. Use /Users/YOUR_USER." >&2
	exit 1
fi
echo "ok    every path is a placeholder"
