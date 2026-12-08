#!/usr/bin/env bash
# Tune one channel on the HDHomeRun and transcode it live, timing each step.
#
#   spikes/captions/live.sh <channel> [encoder] [deint] [seconds]
#
#   channel  a GuideNumber such as 5.1
#   encoder  x264, vt or vt-cc (see transcode.sh)
#   deint    frame, field or off (see transcode.sh)
#   seconds  how long to hold the tuner (default 120)
#
# Holds one tuner while it runs. The device is found by name; set HDHR_HOST
# to use another address. HEIGHT and PROBE pass through to transcode.sh.
# Throwaway code from a check ticket.
set -euo pipefail

channel="${1:?channel, such as 5.1}"
encoder="${2:-x264}"
deint="${3:-frame}"
seconds="${4:-120}"
host="${HDHR_HOST:-hdhomerun.local}"

here="$(cd "$(dirname "$0")" && pwd)"
name="live-$channel-$encoder-$deint"
out="$here/out/$name"
first_bytes="$(mktemp)"
trap 'rm -f "$first_bytes"' EXIT
# An earlier run of the same channel leaves its playlist behind, and the
# loop below would time that one.
rm -rf "$out"

now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
minus() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.2f", a - b }'; }
# 2026-12-07T23:41:17.514-0600 as seconds since 1970, with the milliseconds.
stamp_seconds() {
  perl -MTime::Piece -e '
    my ($date, $millis, $zone) = $ARGV[0] =~ /^(.+)\.(\d+)([-+]\d{4})$/ or die "bad stamp\n";
    printf "%.3f\n", Time::Piece->strptime("$date$zone", "%Y-%m-%dT%H:%M:%S%z")->epoch + "0.$millis";
  ' "$1"
}

start="$(now)"
echo "0.00 s  request sent for $channel (clock $start)"

# The pass-through notes when the device's first bytes arrive, then copies
# the stream to ffmpeg untouched.
curl -sS --fail "http://$host:5004/auto/v$channel?duration=$seconds" \
  | perl -e '
      use Time::HiRes qw(time);
      binmode STDIN; binmode STDOUT; $| = 1;
      my ($file) = @ARGV;
      my $first = 1;
      while (sysread(STDIN, my $buffer, 65536)) {
        if ($first) {
          open(my $mark, ">", $file); printf $mark "%.3f\n", time; close($mark);
          $first = 0;
        }
        print $buffer;
      }
    ' "$first_bytes" \
  | "$here/transcode.sh" "$name" - "$encoder" "$deint" &
pipeline=$!

# Report each step up to the third segment, which is what hls.js wants
# before it starts three segments behind the newest.
labels=("" "first segment in the playlist (a player can start)"
  "two segments in the playlist" "three segments in the playlist")
got_bytes=""
segments=1
while kill -0 "$pipeline" 2>/dev/null && [ "$segments" -le 3 ]; do
  if [ -z "$got_bytes" ] && [ -s "$first_bytes" ]; then
    got_bytes="$(cat "$first_bytes")"
    echo "$(minus "$got_bytes" "$start") s  first bytes from the device"
  fi
  listed="$(grep -c '^seg_' "$out/index.m3u8" 2>/dev/null || true)"
  if [ "${listed:-0}" -ge "$segments" ]; then
    echo "$(minus "$(now)" "$start") s  ${labels[$segments]}"
    if [ "$segments" -eq 1 ] && [ -n "$got_bytes" ]; then
      # ffmpeg stamps the playlist with its own clock, which starts when its
      # first picture comes out of the encoder. A player's "behind live"
      # reading is short by the gap between that and the device's first bytes.
      stamp="$(grep -m1 'PROGRAM-DATE-TIME' "$out/index.m3u8" | cut -d: -f2-)"
      echo "        the playlist clock starts $(minus "$(stamp_seconds "$stamp")" "$got_bytes") s after the first bytes: add that to the page's \"Behind live\""
    fi
    segments=$((segments + 1))
  else
    sleep 0.05
  fi
done

wait "$pipeline"
