#!/bin/sh
# Run the live detector on a recording at real-time pace (ffmpeg -re), as
# it would run on a stream, and report the CPU it and its ffmpeg used.
#
#   sh cpu.sh <recording.ts> <out-prefix>
#
# Writes <out-prefix>.json (decisions, detector CPU, wall time) and
# <out-prefix>.time (rusage of python and its ffmpeg child, from time -l).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
PY=${PY:-$HOME/discord-tv-captures/venv/bin/python}
/usr/bin/time -l "$PY" "$here/detect.py" live "$1" > "$2.json" 2> "$2.time"
