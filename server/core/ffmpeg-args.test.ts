import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  captionLine,
  decodeCaptions,
  ensureSamples,
  probePackets,
  probeStreams,
} from "../testing";
import {
  AUDIO_GROUP,
  audioPlaylist,
  FFMPEG_MASTER_PLAYLIST,
  ffmpegArgs,
  VIDEO_PLAYLIST,
} from "./ffmpeg-args";
import type { LineupChannel, TranscodeRequest } from "./state";

const run = promisify(execFile);

const mpeg2Channel: LineupChannel = {
  number: "7.1",
  name: "WDTV",
  logo: null,
  videoCodec: "MPEG2",
  hd: true,
};
const h264Channel: LineupChannel = {
  number: "23.5",
  name: "WSHP",
  logo: null,
  videoCodec: "H264",
  hd: false,
};

const request = (
  changes: Partial<TranscodeRequest> = {},
): TranscodeRequest => ({
  channel: mpeg2Channel,
  encoder: "x264",
  segmentSeconds: 2,
  outputDir: "/hls/7.1",
  audioTrackCount: 2,
  ...changes,
});

/** Every value of an option, in order. */
const valuesOf = (args: readonly string[], option: string): string[] =>
  args.filter((_, index) => args[index - 1] === option);

/** The value that follows an option, if the option is there. */
const valueOf = (args: readonly string[], option: string): string | undefined =>
  valuesOf(args, option)[0];

/** The list as one would type it, so that a snapshot reads as a command. */
const typed = (args: readonly string[]): string =>
  args.map((arg) => (arg.includes(" ") ? `"${arg}"` : arg)).join(" ");

describe("the argument list", () => {
  test("x264, from an MPEG-2 channel", () => {
    expect(typed(ffmpegArgs(request()))).toMatchInlineSnapshot(
      `"-hide_banner -loglevel warning -fflags +genpts+discardcorrupt -analyzeduration 1000000 -i pipe:0 -map 0:v:0 -map 0:a:0 -map 0:a:1 -vf bwdif=mode=send_frame:parity=auto:deint=interlaced -pix_fmt yuv420p -c:v libx264 -a53cc 1 -preset veryfast -profile:v high -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*2) -c:a aac -ac 2 -ar 48000 -b:a 160k -f hls -hls_time 2 -hls_list_size 10 -hls_flags delete_segments+independent_segments+program_date_time+temp_file -hls_segment_type mpegts -hls_segment_filename /hls/7.1/%v/seg_%05d.ts -master_pl_name ffmpeg.m3u8 -var_stream_map "v:0,agroup:aud a:0,agroup:aud,default:yes a:1,agroup:aud" /hls/7.1/%v/index.m3u8"`,
    );
  });

  test("x264, from an H.264 channel", () => {
    const args = ffmpegArgs(
      request({ channel: h264Channel, audioTrackCount: 1 }),
    );

    expect(typed(args)).toMatchInlineSnapshot(
      `"-hide_banner -loglevel warning -fflags +genpts+discardcorrupt -i pipe:0 -map 0:v:0 -map 0:a:0 -vf bwdif=mode=send_frame:parity=auto:deint=interlaced -pix_fmt yuv420p -c:v libx264 -a53cc 1 -preset veryfast -profile:v high -crf 21 -maxrate 8M -bufsize 12M -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*2) -c:a aac -ac 2 -ar 48000 -b:a 160k -f hls -hls_time 2 -hls_list_size 10 -hls_flags delete_segments+independent_segments+program_date_time+temp_file -hls_segment_type mpegts -hls_segment_filename /hls/7.1/%v/seg_%05d.ts -master_pl_name ffmpeg.m3u8 -var_stream_map "v:0,agroup:aud a:0,agroup:aud,default:yes" /hls/7.1/%v/index.m3u8"`,
    );
  });

  test("VideoToolbox, from an MPEG-2 channel", () => {
    const args = ffmpegArgs(request({ encoder: "videotoolbox" }));

    expect(typed(args)).toMatchInlineSnapshot(
      `"-hide_banner -loglevel warning -fflags +genpts+discardcorrupt -analyzeduration 1000000 -i pipe:0 -map 0:v:0 -map 0:a:0 -map 0:a:1 -vf bwdif=mode=send_frame:parity=auto:deint=interlaced -pix_fmt yuv420p -c:v h264_videotoolbox -a53cc 0 -profile:v high -b:v 6M -maxrate 8M -bufsize 12M -realtime 1 -g 250 -force_key_frames expr:gte(t,n_forced*2) -c:a aac -ac 2 -ar 48000 -b:a 160k -f hls -hls_time 2 -hls_list_size 10 -hls_flags delete_segments+independent_segments+program_date_time+temp_file -hls_segment_type mpegts -hls_segment_filename /hls/7.1/%v/seg_%05d.ts -master_pl_name ffmpeg.m3u8 -var_stream_map "v:0,agroup:aud a:0,agroup:aud,default:yes a:1,agroup:aud" /hls/7.1/%v/index.m3u8"`,
    );
  });

  test("VideoToolbox, from an H.264 channel", () => {
    const args = ffmpegArgs(
      request({
        channel: h264Channel,
        encoder: "videotoolbox",
        audioTrackCount: 1,
      }),
    );

    expect(typed(args)).toMatchInlineSnapshot(
      `"-hide_banner -loglevel warning -fflags +genpts+discardcorrupt -i pipe:0 -map 0:v:0 -map 0:a:0 -vf bwdif=mode=send_frame:parity=auto:deint=interlaced -pix_fmt yuv420p -c:v h264_videotoolbox -a53cc 0 -profile:v high -b:v 6M -maxrate 8M -bufsize 12M -realtime 1 -g 250 -force_key_frames expr:gte(t,n_forced*2) -c:a aac -ac 2 -ar 48000 -b:a 160k -f hls -hls_time 2 -hls_list_size 10 -hls_flags delete_segments+independent_segments+program_date_time+temp_file -hls_segment_type mpegts -hls_segment_filename /hls/7.1/%v/seg_%05d.ts -master_pl_name ffmpeg.m3u8 -var_stream_map "v:0,agroup:aud a:0,agroup:aud,default:yes" /hls/7.1/%v/index.m3u8"`,
    );
  });

  test("only x264 is asked to carry captions", () => {
    expect(valueOf(ffmpegArgs(request()), "-a53cc")).toBe("1");
    expect(
      valueOf(ffmpegArgs(request({ encoder: "videotoolbox" })), "-a53cc"),
    ).toBe("0");
  });

  test("a channel whose codec the device does not name gets ffmpeg's own study time", () => {
    const args = ffmpegArgs(
      request({ channel: { ...mpeg2Channel, videoCodec: null } }),
    );

    expect(args).not.toContain("-analyzeduration");
  });

  test("every audio track gets a playlist of its own, in the stream's order", () => {
    const args = ffmpegArgs(request({ audioTrackCount: 3 }));

    expect(valuesOf(args, "-map")).toEqual([
      "0:v:0",
      "0:a:0",
      "0:a:1",
      "0:a:2",
    ]);
    expect(valueOf(args, "-var_stream_map")).toBe(
      [
        "v:0,agroup:aud",
        "a:0,agroup:aud,default:yes",
        "a:1,agroup:aud",
        "a:2,agroup:aud",
      ].join(" "),
    );
  });

  test("the segment length sets where segments are cut, where key frames go and how many are listed", () => {
    const args = ffmpegArgs(request({ segmentSeconds: 4 }));

    expect(valueOf(args, "-hls_time")).toBe("4");
    expect(valueOf(args, "-force_key_frames")).toBe("expr:gte(t,n_forced*4)");
    expect(valueOf(args, "-hls_list_size")).toBe("5");
  });

  test("everything is written inside the channel's folder", () => {
    const args = ffmpegArgs(request({ outputDir: "/tmp/hls/23.5" }));

    expect(valueOf(args, "-hls_segment_filename")).toBe(
      "/tmp/hls/23.5/%v/seg_%05d.ts",
    );
    expect(args.at(-1)).toBe("/tmp/hls/23.5/%v/index.m3u8");
  });

  test("a folder ffmpeg would read as a pattern is refused", () => {
    expect(() => ffmpegArgs(request({ outputDir: "/tmp/100%/7.1" }))).toThrow(
      /cannot contain %/,
    );
  });

  test.each([0, -1, 1.5, Number.NaN])(
    "an audio track count of %s is refused",
    (audioTrackCount) => {
      expect(() => ffmpegArgs(request({ audioTrackCount }))).toThrow(
        /one audio track or more/,
      );
    },
  );

  test("the same request gives the same list, and is left as it was", () => {
    const asked = request();
    const before = structuredClone(asked);

    expect(ffmpegArgs(asked)).toEqual(ffmpegArgs(asked));
    expect(asked).toEqual(before);
  });
});

/**
 * Runs ffmpeg with the list and the sample on standard input, to the end of
 * the sample or of its first `bytes`.
 */
async function transcode(
  sample: string,
  args: string[],
  bytes?: number,
): Promise<void> {
  const ffmpeg = run("ffmpeg", args);
  const stdin = ffmpeg.child.stdin!;
  // When ffmpeg stops early, its own message is the one to report.
  stdin.on("error", () => undefined);
  createReadStream(sample, bytes ? { end: bytes - 1 } : {}).pipe(stdin);
  await ffmpeg;
}

interface Playlist {
  /** Where the playlist's folder is. */
  dir: string;
  text: string;
  /** The segments it lists, oldest first. */
  segments: string[];
}

async function readPlaylist(
  outputDir: string,
  name: string,
): Promise<Playlist> {
  const text = await readFile(join(outputDir, name), "utf8");
  return {
    dir: join(outputDir, name, ".."),
    text,
    segments: text.split("\n").filter((line) => line.endsWith(".ts")),
  };
}

describe("the x264 command, run on the sample streams", () => {
  let dir: string;
  let mpeg2Dir: string;
  let h264Dir: string;
  let video: Playlist;
  let tracks: Playlist[];

  beforeAll(async () => {
    const samples = await ensureSamples();
    dir = await mkdtemp(join(tmpdir(), "discord-tv-ffmpeg-args-"));
    mpeg2Dir = join(dir, "mpeg2");
    h264Dir = join(dir, "h264");
    await Promise.all([
      transcode(samples.mpeg2, ffmpegArgs(request({ outputDir: mpeg2Dir }))),
      // Only its first segments are looked at, so a few seconds are enough:
      // 4000 whole transport stream packets.
      transcode(
        samples.h264,
        ffmpegArgs(
          request({
            channel: h264Channel,
            outputDir: h264Dir,
            audioTrackCount: 1,
          }),
        ),
        4000 * 188,
      ),
    ]);
    video = await readPlaylist(mpeg2Dir, VIDEO_PLAYLIST);
    tracks = await Promise.all(
      [0, 1].map((track) => readPlaylist(mpeg2Dir, audioPlaylist(track))),
    );
  }, 180_000);

  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("the picture is H.264, deinterlaced, at the source's size, with no sound beside it", async () => {
    const streams = await probeStreams(join(video.dir, video.segments[0]!));

    expect(streams).toHaveLength(1);
    expect(streams[0]).toMatchObject({
      codec_name: "h264",
      field_order: "progressive",
      width: 704,
      height: 480,
      r_frame_rate: "30000/1001",
    });
  });

  test("segments are 2 seconds long and each starts on a key frame", async () => {
    const lengths = [...video.text.matchAll(/^#EXTINF:([\d.]+)/gmu)].map(
      ([, seconds]) => Number(seconds),
    );
    // The last one holds whatever was left when the sample ended.
    const whole = lengths.slice(0, -1);
    expect(whole.length).toBeGreaterThanOrEqual(8);
    for (const length of whole) expect(length).toBeCloseTo(2.002, 3);

    for (const segment of video.segments.slice(0, 3)) {
      const packets = await probePackets(join(video.dir, segment));
      expect(packets[0]?.flags).toContain("K");
      // And nowhere else: one key frame every 2 seconds.
      expect(
        packets.filter((packet) => packet.flags.includes("K")),
      ).toHaveLength(1);
    }
  });

  test("the captions come through", async () => {
    // The segments still listed, end to end, are one stream again.
    const joined = join(dir, "joined.ts");
    await writeFile(
      joined,
      Buffer.concat(
        await Promise.all(
          video.segments.map((segment) => readFile(join(video.dir, segment))),
        ),
      ),
    );

    const captions = await decodeCaptions(joined);

    // The ten segments kept are the sample's last 20 seconds, 12 to 32.
    expect(captions).toContain(captionLine(16));
    expect(captions).toContain(captionLine(22));
    expect(captions).toContain(captionLine(28));
  });

  test("each audio track is stereo AAC in a playlist of its own, in the stream's order", async () => {
    const streams = await Promise.all(
      tracks.map((track) => probeStreams(join(track.dir, track.segments[0]!))),
    );

    // The language is the sample's own mark on each track.
    expect(streams).toMatchObject([
      [{ codec_name: "aac", channels: 2, tags: { language: "eng" } }],
      [{ codec_name: "aac", channels: 2, tags: { language: "spa" } }],
    ]);
    expect(streams.map((found) => found.length)).toEqual([1, 1]);
  });

  test("every playlist stamps every segment with the clock sync needs", () => {
    for (const playlist of [video, ...tracks]) {
      const stamps = playlist.text.match(
        /^#EXT-X-PROGRAM-DATE-TIME:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}/gmu,
      );

      expect(stamps).toHaveLength(playlist.segments.length);
    }
  });

  test("ffmpeg's own master playlist names the playlists and the audio group the way this module does", async () => {
    const master = (
      await readFile(join(mpeg2Dir, FFMPEG_MASTER_PLAYLIST), "utf8")
    )
      .trimEnd()
      .split("\n");
    const streams = master.filter((line) =>
      line.startsWith("#EXT-X-STREAM-INF:"),
    );
    const media = master.filter((line) => line.startsWith("#EXT-X-MEDIA:"));

    // The picture's is the only stream, and the first track the default.
    expect(streams).toHaveLength(1);
    expect(streams[0]).toContain("RESOLUTION=704x480");
    expect(streams[0]).toContain(`AUDIO="${AUDIO_GROUP}"`);
    expect(master.at(-1)).toBe(VIDEO_PLAYLIST);
    expect(media).toHaveLength(2);
    for (const [track, isDefault] of ["YES", "NO"].entries()) {
      expect(media[track]).toContain(`GROUP-ID="${AUDIO_GROUP}"`);
      expect(media[track]).toContain(`DEFAULT=${isDefault}`);
      expect(media[track]).toContain(`URI="${audioPlaylist(track)}"`);
    }
  });

  test("nothing is written outside the playlists' folders but that master playlist", async () => {
    expect((await readdir(mpeg2Dir)).sort()).toEqual([
      "0",
      "1",
      "2",
      FFMPEG_MASTER_PLAYLIST,
    ]);
  });

  test("an H.264 channel is transcoded the same way", async () => {
    const [picture, sound] = await Promise.all(
      [VIDEO_PLAYLIST, audioPlaylist(0)].map(async (name) => {
        const playlist = await readPlaylist(h264Dir, name);
        return probeStreams(join(playlist.dir, playlist.segments[0]!));
      }),
    );

    expect(picture).toMatchObject([
      { codec_name: "h264", width: 640, height: 360 },
    ]);
    expect(sound).toMatchObject([
      { codec_name: "aac", channels: 2, tags: { language: "eng" } },
    ]);
  });
});
