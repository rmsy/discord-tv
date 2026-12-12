#!/bin/sh
# Record raw transport streams straight from the HDHomeRun, several
# channels at once, for the ad detection check (ticket 384).
#
#   record.sh [--at HH:MM] <minutes> <channel>...
#
# Waits until HH:MM local time if given. Before each channel it reads
# status.json and skips the channel if taking a tuner would leave none
# free, so viewers at home and on the site keep one. Recordings and logs
# go to $CAPTURES (default ~/discord-tv-captures/rec), never the repo.
# If a stream drops before the end time, it reconnects and writes the next
# part (<name>.ts, <name>.p2.ts, ...), logging the gap.
set -eu

HOST="${HDHR_HOST:-hdhomerun.local}"
OUT="${CAPTURES:-$HOME/discord-tv-captures/rec}"
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd -P)
repo=$(cd "$(dirname "$0")" && git rev-parse --show-toplevel)
repo=$(cd "$repo" && pwd -P)
case "$OUT/" in "$repo/"*)
  echo "refusing to record inside the repo" >&2; exit 1 ;; esac

if [ "${1:-}" = "--at" ]; then
  at="$2"; shift 2
  now=$(date +%s)
  target=$(date -j -f "%Y-%m-%d %H:%M" "$(date +%Y-%m-%d) $at" +%s)
  [ "$target" -le "$now" ] && target=$((target + 86400))
  echo "waiting until $(date -r "$target")"
  # Poll the wall clock: sleep's own clock stops while the Mac sleeps.
  while [ "$(date +%s)" -lt "$target" ]; do sleep 15; done
fi

minutes="$1"; shift
stamp=$(date +%Y%m%d-%H%M)

free_tuners() {
  curl -s --max-time 5 "http://$HOST/status.json" |
    python3 -c 'import json,sys; print(sum(1 for t in json.load(sys.stdin) if len(t) == 1))'
}

end=$(( $(date +%s) + minutes * 60 ))

record_until_end() {  # <channel> <file stem>
  part=1
  while [ "$(date +%s)" -lt "$((end - 5))" ]; do
    f="$2.ts"; [ "$part" -gt 1 ] && f="$2.p$part.ts"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$f.start"
    curl -s --max-time $((end - $(date +%s))) -o "$f" "http://$HOST:5004/auto/v$1" || true
    if [ "$(date +%s)" -lt "$((end - 5))" ]; then
      sleep 3
      # The dropped stream freed its tuner: take it back only if one stays free.
      free=$(free_tuners || echo 0)
      if [ "$free" -le 1 ]; then
        echo "$(date '+%F %T') $1 dropped, stopping: $free tuner(s) free" >> "$OUT/$stamp.log"
        return
      fi
      echo "$(date '+%F %T') $1 dropped, reconnecting" >> "$OUT/$stamp.log"
    fi
    part=$((part + 1))
  done
}

pids=""
for ch in "$@"; do
  free=$(free_tuners || echo 0)
  if [ "$free" -le 1 ]; then
    echo "$(date '+%F %T') skip $ch: $free tuner(s) free" | tee -a "$OUT/$stamp.log"
    continue
  fi
  stem="$OUT/$stamp-$ch"
  echo "$(date '+%F %T') start $ch -> $stem.ts ($free free before)" | tee -a "$OUT/$stamp.log"
  record_until_end "$ch" "$stem" &
  pids="$pids $!"
  sleep 2
done

for p in $pids; do wait "$p" || true; done
echo "$(date '+%F %T') done" | tee -a "$OUT/$stamp.log"
ls -l "$OUT"/"$stamp"-*.ts 2>/dev/null | tee -a "$OUT/$stamp.log"
