#!/bin/sh
# Contact sheet of a recording at the given media times, for checking
# break edges by eye. Times are seconds from the start of the file.
#
#   sheet.sh <recording.ts> <out.jpg> <t1> <t2> ...
#
# Each frame is 384x216, five to a row, in the order given (this ffmpeg
# has no drawtext, so times are not written on the frames). The
# sheet shows a broadcast: write it outside the repo.
set -eu
src="$1"; out="$2"; shift 2
tmp=$(mktemp -d)
i=0
for t in "$@"; do
  ffmpeg -v error -y -ss "$t" -i "$src" -frames:v 1 \
    -vf "yadif=deint=interlaced,scale=384:216" \
    "$tmp/$(printf %03d $i).png" 2>/dev/null ||
    ffmpeg -v error -y -f lavfi -i color=c=gray:s=384x216 -frames:v 1 "$tmp/$(printf %03d $i).png"
  i=$((i + 1))
done
cols=5
rows=$(( (i + cols - 1) / cols ))
ffmpeg -v error -y -framerate 1 -i "$tmp/%03d.png" -vf "tile=${cols}x${rows}:padding=4:color=white" -frames:v 1 "$out"
rm -rf "$tmp"
