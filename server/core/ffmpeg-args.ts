// The ffmpeg command for one channel: the device's stream in on standard
// input, HLS out into the channel's folder (S1, S2). Every option is one the
// checks on the real device found to work: docs/findings/captions.md for the
// picture and docs/findings/audio.md for the sound.
import type { Encoder, FfmpegArgsCore, TranscodeRequest } from "./state";

/**
 * The master playlist ffmpeg writes into the channel's folder, once, when
 * every playlist below has its first segment. It cannot label an audio track
 * or mark one as descriptive, so pages load the supervisor's `ENTRY_PLAYLIST`
 * instead. Its `EXT-X-STREAM-INF` line has this run's real size, bitrate and
 * codecs, and is where the supervisor's own comes from.
 */
export const FFMPEG_MASTER_PLAYLIST = "ffmpeg.m3u8";

/** The picture's playlist, from the channel's folder. It carries no sound. */
export const VIDEO_PLAYLIST = "0/index.m3u8";

/** The playlist of one audio track, numbered from 0 in the stream's order. */
export const audioPlaylist = (track: number): string =>
  `${track + 1}/index.m3u8`;

const AUDIO_GROUP_NAME = "aud";

/**
 * The audio group the picture's `EXT-X-STREAM-INF` line names in ffmpeg's
 * master playlist. A master playlist that copies the line gives its audio
 * tracks this `GROUP-ID`.
 */
export const AUDIO_GROUP = `group_${AUDIO_GROUP_NAME}`;

const QUIET = ["-hide_banner", "-loglevel", "warning"];

/**
 * How long ffmpeg may study the input before it starts. One second is enough
 * for MPEG-2 and gives a picture two seconds sooner. H.264 channels put key
 * frames up to 10 seconds apart and can start broken on less than ffmpeg's
 * own 5 seconds, so they and anything unknown keep it.
 */
const study = (videoCodec: string | null): string[] =>
  videoCodec === "MPEG2" ? ["-analyzeduration", "1000000"] : [];

const input = (videoCodec: string | null): string[] => [
  // Every tune starts with damaged packets.
  ...["-fflags", "+genpts+discardcorrupt"],
  ...study(videoCodec),
  ...["-i", "pipe:0"],
];

/**
 * One picture per interlaced frame, and progressive channels left alone.
 * `yadif` costs ten times as much.
 */
const DEINTERLACE = "bwdif=mode=send_frame:parity=auto:deint=interlaced";

const ENCODERS: Record<Encoder, string[]> = {
  x264: [
    // a53cc carries the broadcast's captions inside the picture (P3).
    ...["-c:v", "libx264", "-a53cc", "1"],
    ...["-preset", "veryfast", "-profile:v", "high"],
    ...["-crf", "21", "-maxrate", "8M", "-bufsize", "12M"],
    // A key frame only where one is forced.
    ...["-sc_threshold", "0"],
  ],
  videotoolbox: [
    // With a53cc on, ffmpeg writes a stream that cannot be decoded (#55), so
    // this encoder has no captions.
    ...["-c:v", "h264_videotoolbox", "-a53cc", "0"],
    ...["-profile:v", "high"],
    ...["-b:v", "6M", "-maxrate", "8M", "-bufsize", "12M"],
    ...["-realtime", "1"],
    // A key frame only where one is forced. ffmpeg would otherwise ask this
    // encoder for one every 12 pictures.
    ...["-g", "250"],
  ],
};

/** The source's size, at one quality (S2). */
const video = (encoder: Encoder, segmentSeconds: number): string[] => [
  ...["-vf", DEINTERLACE, "-pix_fmt", "yuv420p"],
  ...ENCODERS[encoder],
  // A key frame at the start of every segment, whatever the frame rate.
  ...["-force_key_frames", `expr:gte(t,n_forced*${segmentSeconds})`],
];

/** Every track becomes stereo AAC. A 5.1 track is mixed down. */
const AUDIO = ["-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "160k"];

const tracks = (audioTrackCount: number): number[] =>
  Array.from({ length: audioTrackCount }, (_, track) => track);

/** One input stream per playlist: the picture first, then each track. */
const maps = (audioTrackCount: number): string[] => [
  ...["-map", "0:v:0"],
  ...tracks(audioTrackCount).flatMap((track) => ["-map", `0:a:${track}`]),
];

/**
 * What goes in which playlist (P4): the picture alone, and each audio track
 * alone, so that a page can change track without the picture stopping.
 * Without a default track, ffmpeg's master playlist lists each audio
 * playlist as a stream of its own beside the picture's.
 */
const variants = (audioTrackCount: number): string => {
  const group = `agroup:${AUDIO_GROUP_NAME}`;
  return [
    `v:0,${group}`,
    ...tracks(audioTrackCount).map(
      (track) => `a:${track},${group}${track === 0 ? ",default:yes" : ""}`,
    ),
  ].join(" ");
};

/** How much of the stream the playlists list, and so how much is kept. */
const WINDOW_SECONDS = 20;

const HLS_FLAGS = [
  "delete_segments",
  "independent_segments",
  // The clock that keeps viewers in step (T5).
  "program_date_time",
  // A page never reads a half-written segment.
  "temp_file",
].join("+");

const hls = (
  outputDir: string,
  segmentSeconds: number,
  audioTrackCount: number,
): string[] => [
  ...["-f", "hls", "-hls_time", `${segmentSeconds}`],
  ...["-hls_list_size", `${Math.ceil(WINDOW_SECONDS / segmentSeconds)}`],
  ...["-hls_flags", HLS_FLAGS],
  ...["-hls_segment_type", "mpegts"],
  ...["-hls_segment_filename", `${outputDir}/%v/seg_%05d.ts`],
  ...["-master_pl_name", FFMPEG_MASTER_PLAYLIST],
  ...["-var_stream_map", variants(audioTrackCount)],
  // %v is the playlist's number: 0 for the picture, 1 and up for the tracks.
  `${outputDir}/%v/index.m3u8`,
];

export const ffmpegArgs: FfmpegArgsCore["ffmpegArgs"] = ({
  channel,
  encoder,
  segmentSeconds,
  outputDir,
  audioTrackCount,
}: TranscodeRequest) => {
  if (!Number.isInteger(audioTrackCount) || audioTrackCount < 1) {
    // With none, ffmpeg would run and every viewer would hear nothing.
    throw new Error("A stream has one audio track or more.");
  }
  if (outputDir.includes("%")) {
    // ffmpeg reads % in these paths as a place to put a number.
    throw new Error("The HLS folder's path cannot contain %.");
  }
  return [
    ...QUIET,
    ...input(channel.videoCodec),
    ...maps(audioTrackCount),
    ...video(encoder, segmentSeconds),
    ...AUDIO,
    ...hls(outputDir, segmentSeconds, audioTrackCount),
  ];
};
