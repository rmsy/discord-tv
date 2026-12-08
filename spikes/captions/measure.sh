#!/usr/bin/env bash
# Transcode a capture several ways, as fast as possible, and report for each
# way: CPU used per second of video, and whether the captions came through.
#
#   spikes/captions/measure.sh <capture.ts> <encoder:deint[:height]>...
#   spikes/captions/measure.sh ~/capture-5.1.ts x264:frame x264:field vt:frame
#
# The capture is a raw recording from the device, for example
#   curl -o capture.ts "http://hdhomerun.local:5004/auto/v5.1?duration=75"
# Keep it outside the repo. Throwaway code from a check ticket.
set -euo pipefail

capture="${1:?capture file}"
shift
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# captions() names its file inside an ffmpeg filter, where : , [ ; and '
# in a path mean something else. A link with a plain name avoids that.
ln -s "$(cd "$(dirname "$capture")" && pwd)/$(basename "$capture")" "$work/capture.ts"
capture="$work/capture.ts"

# Caption text of the first caption channel (CC1), one line per change.
captions() {
  ffmpeg -hide_banner -loglevel fatal -f lavfi -i "movie=$1[out0+subcc]" \
    -map 0:s:0 -c:s srt -f srt - 2>/dev/null </dev/null \
    | grep -v -E '^[0-9]*$|-->' | sed -E 's/<[^>]+>|\{[^}]*\}//g' | awk '!seen[$0]++' || true
}
frames() {
  ffprobe -v error -count_frames -select_streams v:0 \
    -show_entries stream=nb_read_frames -of csv=p=0 "$1" 2>/dev/null | tail -1
}
duration() {
  ffprobe -v fatal -show_entries format=duration -of csv=p=0 "$1" 2>/dev/null | tail -1
}

seconds="$(duration "$capture")"
captions "$capture" > "$work/source.txt"
echo "capture: ${seconds} s of video, $(wc -l < "$work/source.txt" | tr -d ' ') caption lines"
if [ ! -s "$work/source.txt" ]; then
  echo "No captions could be read from the capture, so it can prove nothing." >&2
  exit 1
fi
printf '%-18s %9s %9s %8s %8s  %s\n' variant cpu-sec cores frames lines captions

for variant in "$@"; do
  IFS=: read -r encoder deint height <<< "$variant"
  name="measure-$encoder-$deint${height:+-$height}"
  # time -l reports user and system CPU seconds for ffmpeg and its threads.
  if ! HEIGHT="$height" FAST=1 KEEP=1 /usr/bin/time -l \
    "$here/transcode.sh" "$name" "$capture" "$encoder" "$deint" \
    > "$work/log" 2>&1 </dev/null; then
    printf '%-18s the transcode failed:\n' "$variant"
    # Everything before the figures that time adds at the end.
    tr '\r' '\n' < "$work/log" | sed '/ real /,$d' | grep -v '^frame=' | tail -5 | sed 's/^/    /'
    rm -rf "$here/out/$name"
    continue
  fi
  cpu="$(awk '/ real / { print $3 + $5 }' "$work/log")"
  cat "$here/out/$name"/seg_*.ts > "$work/joined.ts"
  captions "$work/joined.ts" > "$work/output.txt"
  lines="$(wc -l < "$work/output.txt" | tr -d ' ')"
  # Lines of the source that the output lacks or has out of order.
  missing="$({ diff "$work/source.txt" "$work/output.txt" || true; } | grep -c '^<' || true)"
  printf '%-18s %9.1f %9.2f %8s %8s  %s\n' "${variant}" "$cpu" \
    "$(awk -v c="$cpu" -v s="$seconds" 'BEGIN { print c / s }')" \
    "$(frames "$work/joined.ts")" "$lines" "$missing of the source's lines missing or moved"
  rm -rf "$here/out/$name"
done
