#!/usr/bin/env bash
# Set an issue to In Progress on the Discord TV project board.
#
#   scripts/issue-start.sh 12
#
# This is the one board write an agent may make (see CLAUDE.md). The board
# moves the issue to Done by itself when the pull request that fixes it merges.
set -euo pipefail

owner=rmsy
project=11 # https://github.com/users/rmsy/projects/11
repo=rmsy/discord-tv

issue="${1:-}"
if ! [[ "$issue" =~ ^[0-9]+$ ]]; then
  echo "Usage: scripts/issue-start.sh <issue number>" >&2
  exit 2
fi

read -r state url < <(gh issue view "$issue" --repo "$repo" --json state,url --jq '"\(.state) \(.url)"')
# gh issue view also resolves pull request numbers.
if [[ "$url" != */issues/* ]]; then
  echo "#$issue is a pull request, not an issue; project board left alone."
  exit 0
fi
if [ "$state" != "OPEN" ]; then
  echo "#$issue is not open; project board left alone."
  exit 0
fi

# Adding is a no-op when the issue is already on the board.
gh project item-add "$project" --owner "$owner" --url "$url" >/dev/null
gh project item-edit "$project" --owner "$owner" --url "$url" \
  --field Status --value "In Progress" >/dev/null
echo "#$issue is In Progress on the project board: $url"
