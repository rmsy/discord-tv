#!/usr/bin/env bash
# Package one channel as HLS with one audio rendition per broadcast audio track.
#
#   spikes/audio/package.sh 13.1            live, from the device
#   spikes/audio/package.sh /path/to/cap.ts a capture, replayed at real speed
#
# Environment:
#   OUT=<dir>        where the HLS goes. Must be outside the repo: it is a
#                    recording of a broadcast. Default: a new temporary folder.
#   SEG=mpegts|fmp4  segment type (default mpegts)
#   ENC=x264|vt      video encoder (default x264). vt is VideoToolbox, whose
#                    output Chrome would not play with captions on; see the
#                    findings.
#   A53CC=0|1        VideoToolbox only: carry the broadcast's captions (default 1)
#   DESCRIPTIVE=2    tracks to mark as descriptive audio beyond the ones ffmpeg
#                    sees marked, counted from 0 in ffprobe's order ("2", "1,2").
#                    13.1's third track is 2. probe-results.json says which.
#   TONES=1          mix a different quiet tone into each track (440 Hz, 880 Hz,
#                    1320 Hz, 1760 Hz) so a test can tell which one is playing
#   SECONDS_MAX=<n>  stop after n seconds (default 600) so a tuner is never
#                    left held
#
# The audio tracks are read with ffprobe first, because the HLS muxer has to
# be told about every rendition before it starts.
#
# Throwaway code for ticket 3.
set -euo pipefail

src="${1:?channel number or capture file}"
device="${HDHR_HOST:-hdhomerun.local}"
out="${OUT:-$(mktemp -d -t hls-audio-spike)}"
seg="${SEG:-mpegts}"
enc="${ENC:-x264}"
limit="${SECONDS_MAX:-600}"

# Refuse an output folder inside this worktree or the main checkout, however
# it was written (relative, through a link).
mkdir -p "$out"
out="$(cd "$out" && pwd -P)"
here="$(dirname "$0")"
worktree="$(cd "$(git -C "$here" rev-parse --show-toplevel)" && pwd -P)"
checkout="$(cd "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)/.." && pwd -P)"
case "$out/" in
"$worktree"/* | "$checkout"/*)
  rmdir "$out" 2>/dev/null || true
  echo "OUT must be outside the repo" >&2
  exit 2
  ;;
esac

if [ -f "$src" ]; then
  probe_from="$src"
  # A capture is short, so it repeats until the time limit.
  input=(-re -stream_loop -1 -i "$src")
else
  # A short look at the channel to learn its audio tracks, then the real run.
  probe_from="$out/probe.ts"
  curl -s -o "$probe_from" --max-time 3 "http://$device:5004/auto/v$src" || true
  input=(-i pipe:0)
fi

# One line per audio stream: language, then "descriptive" where ffmpeg saw it marked.
tracks=()
while IFS= read -r line; do tracks+=("$line"); done < <(
  ffprobe -v error -analyzeduration 10M -probesize 20M -select_streams a \
    -show_entries stream_tags=language:stream_disposition=visual_impaired \
    -of csv=p=0 "$probe_from" | grep -v '^$'
)
rm -f "$out/probe.ts"
[ "${#tracks[@]}" -gt 0 ] || {
  echo "no audio streams found" >&2
  exit 1
}

# The broadcast gives an ISO 639-2 code. The menu wants a label and HLS wants
# an RFC 5646 tag.
describe() {
  case "$1" in
  eng) name="English" tag=en ;;
  spa) name="Spanish" tag=es ;;
  fra | fre) name="French" tag=fr ;;
  *) name="Audio" tag=und ;;
  esac
}

maps=(-map 0:v:0)
tones=()
vsm="v:0,agroup:aud"
media=()
declare -a seen=()
for i in "${!tracks[@]}"; do
  IFS=, read -r visual_impaired lang <<<"${tracks[$i]}"
  lang="${lang:-und}"
  describe "$lang"
  characteristics=""
  # DESCRIPTIVE: tracks the PMT marks as descriptive where ffmpeg does not see
  # it (the AC-3 descriptor's bsmod; see probe.py).
  if [ "$visual_impaired" = "1" ] || [[ ",${DESCRIPTIVE:-}," == *",$i,"* ]]; then
    # D30 in docs/requirements.md: a descriptive track names its language
    # only when it has one and it is not English. A language describe() has
    # no name for counts as none here.
    case "$tag" in
    en | und) name="Descriptive audio" ;;
    *) name="Descriptive audio ($name)" ;;
    esac
    characteristics=',CHARACTERISTICS="public.accessibility.describes-video"'
  fi
  # NAME must be unique within the group. A repeat gets a number.
  n=1
  for s in "${seen[@]:-}"; do [ "$s" = "$name" ] && n=$((n + 1)); done
  seen+=("$name")
  [ "$n" -gt 1 ] && name="$name $n"
  vsm+=" a:$i,agroup:aud,language:$lang"
  default=NO
  if [ "$i" = 0 ]; then
    default=YES
    vsm+=",default:yes"
  fi
  media+=("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",NAME=\"$name\",LANGUAGE=\"$tag\",DEFAULT=$default,AUTOSELECT=YES$characteristics,CHANNELS=\"2\",URI=\"$((i + 1))/index.m3u8\"")
  maps+=(-map "0:a:$i")
  if [ "${TONES:-}" = 1 ]; then
    # Added inside the track's own filter chain. A separate sine source mixed
    # in with amix stalled ffmpeg 8.0.1 after a few seconds on some inputs.
    hz=$((440 * (i + 1)))
    tones+=("-filter:a:$i" "aformat=sample_rates=48000:channel_layouts=stereo,aeval=val(0)+0.25*sin(2*PI*$hz*t)|val(1)+0.25*sin(2*PI*$hz*t)")
  fi
done

# The labelled master playlist. ffmpeg's own (master-ffmpeg.m3u8) names every
# rendition "audio_N" and cannot mark one as descriptive. Its EXT-X-STREAM-INF
# line does have this run's real bandwidth, size and codecs, so that one line
# is taken from it once ffmpeg has written it.
write_master() {
  for _ in $(seq 300); do
    [ -s "$out/master-ffmpeg.m3u8" ] && break
    sleep 0.2
  done
  sleep 0.2
  {
    echo "#EXTM3U"
    echo "#EXT-X-VERSION:7"
    echo "#EXT-X-INDEPENDENT-SEGMENTS"
    printf '%s\n' "${media[@]}"
    grep '^#EXT-X-STREAM-INF' "$out/master-ffmpeg.m3u8" | sed 's/AUDIO="[^"]*"/AUDIO="aud"/'
    echo "0/index.m3u8"
  } >"$out/master.m3u8.tmp"
  mv "$out/master.m3u8.tmp" "$out/master.m3u8"
}

# The video options are ticket 2's (docs/findings/captions.md): x264 carries
# the broadcast's captions, VideoToolbox does not.
if [ "$enc" = x264 ]; then
  video=(-c:v libx264 -a53cc 1 -preset veryfast -profile:v high -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0)
else
  video=(-c:v h264_videotoolbox -realtime 1 -b:v 4M -a53cc "${A53CC:-1}")
fi

if [ "$seg" = fmp4 ]; then
  segopts=(-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 -hls_segment_filename "$out/%v/seg_%05d.m4s")
else
  segopts=(-hls_segment_type mpegts -hls_segment_filename "$out/%v/seg_%05d.ts")
fi

cmd=(
  ffmpeg -hide_banner -loglevel warning -stats -y
  -fflags +genpts+discardcorrupt
  "${input[@]}"
  "${maps[@]}"
  ${tones[@]+"${tones[@]}"} # an empty array is an error in bash 3.2 under set -u
  -vf "bwdif=mode=send_frame:parity=auto:deint=interlaced" -pix_fmt yuv420p
  "${video[@]}"
  -force_key_frames "expr:gte(t,n_forced*2)"
  -c:a aac -ac 2 -ar 48000 -b:a 160k
  -f hls -hls_time 2 -hls_list_size 10
  -hls_flags delete_segments+independent_segments+program_date_time+temp_file
  "${segopts[@]}"
  -master_pl_name master-ffmpeg.m3u8
  -var_stream_map "$vsm"
  -t "$limit"
  "$out/%v/index.m3u8"
)

write_master &
echo "output: $out" >&2
printf '%q ' "${cmd[@]}" >"$out/command.txt"
echo >>"$out/command.txt"

if [ -f "$src" ]; then
  exec "${cmd[@]}"
else
  # The device closes nothing by itself, so curl carries the time limit too.
  curl -s --max-time "$((limit + 5))" "http://$device:5004/auto/v$src" | "${cmd[@]}"
fi
