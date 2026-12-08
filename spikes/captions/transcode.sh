#!/usr/bin/env bash
# Transcode one MPEG-TS input to HLS the way ticket 2 tests it.
#
#   spikes/captions/transcode.sh <name> <input> [encoder] [deint]
#
#   name     folder under spikes/captions/out/ to write into
#   input    a .ts file, or - to read the stream from stdin (live)
#   encoder  x264 (default), vt (VideoToolbox, no captions) or
#            vt-cc (VideoToolbox with captions: broken, kept to show it)
#   deint    frame (default: one picture per frame), field (one per field,
#            doubles the frame rate) or off
#
# Environment:
#   HEIGHT=720  scale the picture to this height
#   FAST=1      read a file as fast as possible instead of at its own speed
#   KEEP=1      keep every segment instead of the last ten
#   PROBE=1.0   the longest ffmpeg may study the input before it starts, in
#               seconds (its own default is 5)
#
# Throwaway code from a check ticket. The findings are in
# docs/findings/captions.md.
set -euo pipefail

name="${1:?name}"
input="${2:?input file, or - for stdin}"
encoder="${3:-x264}"
deint="${4:-frame}"

out="$(cd "$(dirname "$0")" && pwd)/out/$name"
rm -rf "$out"
mkdir -p "$out"

in_args=(-fflags +genpts+discardcorrupt)
if [ -n "${PROBE:-}" ]; then
  in_args+=(-analyzeduration "$(awk -v s="$PROBE" 'BEGIN { printf "%d", s * 1000000 }')")
fi
if [ "$input" = "-" ]; then
  in_args+=(-i pipe:0)
elif [ -n "${FAST:-}" ]; then
  in_args+=(-i "$input")
else
  in_args+=(-re -i "$input")
fi

# deint=interlaced leaves progressive frames (720p channels) untouched.
case "$deint" in
  frame) filters="bwdif=mode=send_frame:parity=auto:deint=interlaced" ;;
  field) filters="bwdif=mode=send_field:parity=auto:deint=interlaced" ;;
  off) filters="" ;;
  *) echo "deint must be frame, field or off" >&2; exit 2 ;;
esac
if [ -n "${HEIGHT:-}" ]; then
  filters="${filters:+$filters,}scale=-2:$HEIGHT"
fi

# a53cc carries the broadcast captions into the H.264 stream as SEI. It is
# the default in both encoders and spelled out because it is the point.
case "$encoder" in
  x264)
    venc=(-c:v libx264 -a53cc 1 -preset veryfast -profile:v high
      -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0)
    ;;
  vt | vt-cc)
    # With a53cc on, ffmpeg's VideoToolbox encoder writes a damaged stream.
    a53cc=0
    [ "$encoder" = "vt-cc" ] && a53cc=1
    venc=(-c:v h264_videotoolbox -a53cc "$a53cc" -profile:v high
      -b:v 6M -maxrate 8M -bufsize 12M -realtime 1)
    ;;
  *) echo "encoder must be x264, vt or vt-cc" >&2; exit 2 ;;
esac

hls_flags=independent_segments+program_date_time+temp_file
hls_list_size=0
if [ -z "${KEEP:-}" ]; then
  hls_flags="delete_segments+$hls_flags"
  hls_list_size=10
fi

# "null" is ffmpeg's filter that changes nothing.
exec ffmpeg -hide_banner -loglevel warning -stats \
  "${in_args[@]}" \
  -map 0:v:0 -map 0:a:0 \
  -vf "${filters:-null}" \
  "${venc[@]}" -pix_fmt yuv420p \
  -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -b:a 160k -ac 2 \
  -f hls -hls_time 2 -hls_list_size "$hls_list_size" -hls_flags "$hls_flags" \
  -hls_segment_filename "$out/seg_%05d.ts" \
  "$out/index.m3u8"
