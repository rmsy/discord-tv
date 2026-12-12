#!/bin/sh
# Everything the review needs from one finished recording, written beside
# it in $WORK (default ~/discord-tv-captures/work), never the repo:
# the detector's frames (.npz), Comskip's proposed breaks (.edl), overview
# sheets, and a scan of every PID and PMT stream type for SCTE-35.
#
#   process.sh <recording.ts>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
src="$1"; name=$(basename "$src" .ts)
W="${WORK:-$HOME/discord-tv-captures/work}"; mkdir -p "$W/cs" "$W/scte"
PY="${PY:-$HOME/discord-tv-captures/venv/bin/python}"
COMSKIP="${COMSKIP:-$HOME/discord-tv-captures/src/Comskip/comskip}"

"$PY" "$here/extract.py" "$src" "$W/$name.npz" & extract=$!
"$COMSKIP" -q -t --ini="$here/comskip.ini" --output="$W/cs" "$src" > "$W/cs/$name.out" 2>&1 & comskip=$!

{
  tsanalyze --normalized "$src" > "$W/scte/$name.analyze.txt" 2>&1
  tsp -I file "$src" -P tables --tid 0x02 -O drop 2> "$W/scte/$name.pmt.err" |
    grep -o 'Elementary stream: type 0x[0-9A-Fa-f]*[^,]*' | sort | uniq -c > "$W/scte/$name.pmt-types.txt"
  # An empty list would read as "no SCTE-35": make a failed scan loud.
  [ -s "$W/scte/$name.pmt-types.txt" ] || { echo "$name: PMT scan found nothing" >&2; exit 1; }
  tsp -I file "$src" -P splicemonitor -O drop > "$W/scte/$name.splice.txt" 2>&1
} & scan=$!
wait "$extract"; wait "$comskip"; wait "$scan"
"$PY" "$here/overview.py" "$W/$name.npz" "$W/ov-$name"
echo "$name processed"
