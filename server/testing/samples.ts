/**
 * The synthetic sample streams the fake device plays. ffmpeg makes them the
 * first time they are asked for and they are kept in the temp folder, so no
 * broadcast recording is ever needed (D22).
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { addCaptions } from "./captions";

const run = promisify(execFile);

/**
 * Every sample has this many pictures. At 30000/1001 pictures a second that is
 * 32.032 seconds, the shortest length that is also a whole number of AC-3
 * frames (1001), so a sample repeats with no gap in picture or sound.
 */
const VIDEO_FRAMES = 960;
const AUDIO_FRAMES = 1001;

/** The length of every sample, in the 90 kHz ticks MPEG timestamps use. */
export const SAMPLE_TICKS = VIDEO_FRAMES * 3003;

/** The text of the nth caption line in the MPEG-2 sample. One a second. */
export function captionLine(index: number): string {
  return `TEST CAPTION ${String(index).padStart(2, "0")}`;
}

/** Where the two samples are. Each is `SAMPLE_TICKS` long. */
export interface Samples {
  /**
   * What most channels broadcast: interlaced MPEG-2 at 704 by 480, captions,
   * and two AC-3 tracks, English (a 440 Hz tone) and Spanish (880 Hz).
   */
  readonly mpeg2: string;
  /**
   * What four channels broadcast: H.264 with one AC-3 track (660 Hz). It has
   * no captions.
   */
  readonly h264: string;
}

/** A build this old was abandoned by a process that died. */
const ABANDONED_MS = 60_000;

const QUIET = ["-hide_banner", "-loglevel", "error", "-y"];
const FRAME_RATE = "30000/1001";

function tone(hertz: number): string[] {
  return ["-f", "lavfi", "-i", `sine=frequency=${hertz}:sample_rate=48000`];
}

const AC3 = ["-c:a", "ac3", "-ac", "2", "-b:a", "192k"];
const LENGTH = ["-frames:v", `${VIDEO_FRAMES}`, "-frames:a", `${AUDIO_FRAMES}`];

/** Interlaced pictures with no captions yet, each one stored whole. */
const MPEG2_PICTURE_ARGS = [
  ...QUIET,
  ...["-f", "lavfi"],
  // Twice the picture rate, woven into fields, so the two fields of a picture
  // differ as they do on air.
  ...["-i", `testsrc2=size=704x480:rate=60000/1001,interlace=scan=tff`],
  ...["-frames:v", `${VIDEO_FRAMES}`],
  ...["-c:v", "mpeg2video", "-flags", "+ildct+ilme", "-pix_fmt", "yuv420p"],
  // No B-frames: addCaptions needs pictures in the order they are shown.
  ...["-q:v", "3", "-g", "1", "-bf", "0"],
  ...["-f", "mpeg2video"],
];

/** The captioned pictures, encoded as a station would, with both tracks. */
const MPEG2_ARGS = [
  ...tone(440),
  ...tone(880),
  ...["-map", "0:v", "-map", "1:a", "-map", "2:a"],
  ...["-c:v", "mpeg2video", "-flags", "+ildct+ilme+cgop", "-aspect", "4:3"],
  ...["-b:v", "1200k", "-maxrate", "2000k", "-bufsize", "1835k"],
  // Closed groups of pictures need scene detection off.
  ...["-g", "15", "-bf", "2", "-sc_threshold", "1000000000"],
  ...AC3,
  ...LENGTH,
  ...["-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=spa"],
  ...["-f", "mpegts"],
];

const H264_ARGS = [
  ...QUIET,
  ...["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=${FRAME_RATE}`],
  ...tone(660),
  ...["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
  ...["-b:v", "600k", "-g", "30"],
  ...AC3,
  ...LENGTH,
  ...["-metadata:s:a:0", "language=eng"],
  ...["-f", "mpegts"],
];

async function makeMpeg2(dir: string): Promise<void> {
  const pictures = join(dir, "pictures.m2v");
  await run("ffmpeg", [...MPEG2_PICTURE_ARGS, pictures]);
  await writeFile(pictures, addCaptions(await readFile(pictures), captionLine));
  await run("ffmpeg", [
    ...QUIET,
    ...["-f", "mpegvideo", "-r", FRAME_RATE, "-i", pictures],
    ...MPEG2_ARGS,
    join(dir, "mpeg2.ts"),
  ]);
  await rm(pictures);
}

async function ffmpegVersion(): Promise<string> {
  try {
    return (await run("ffmpeg", ["-version"])).stdout;
  } catch (cause) {
    throw new Error(
      "Could not run ffmpeg. The sample streams are made with it; install it and try again.",
      { cause },
    );
  }
}

/** Makes the folder to build in, unless another process is building there. */
async function claim(building: string): Promise<boolean> {
  try {
    await mkdir(building);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const { mtimeMs } = await stat(building).catch(() => ({
    mtimeMs: Date.now(),
  }));
  if (Date.now() - mtimeMs > ABANDONED_MS) {
    await rm(building, { recursive: true, force: true });
  }
  return false;
}

async function generate(): Promise<Samples> {
  // A change to the recipe or to ffmpeg gets a folder of its own. The recipe
  // is this file and the captions it adds.
  const key = createHash("sha256").update(await ffmpegVersion());
  for (const source of ["./samples.ts", "./captions.ts"]) {
    key.update(await readFile(new URL(source, import.meta.url)));
  }
  const dir = join(
    tmpdir(),
    `discord-tv-samples-${key.digest("hex").slice(0, 16)}`,
  );
  const samples = {
    mpeg2: join(dir, "mpeg2.ts"),
    h264: join(dir, "h264.ts"),
  };
  const made = () => existsSync(samples.mpeg2) && existsSync(samples.h264);

  // Built to one side and moved into place whole, so that nobody reads a
  // half-written sample. Making the folder is also the lock: test files run
  // in several processes, and only the first of them does the work.
  const building = `${dir}.building`;
  while (!made()) {
    if (!(await claim(building))) {
      await sleep(100);
      continue;
    }
    try {
      await Promise.all([
        makeMpeg2(building),
        run("ffmpeg", [...H264_ARGS, join(building, "h264.ts")]),
      ]);
      // What is left of a folder the system has cleaned files out of.
      await rm(dir, { recursive: true, force: true });
      await rename(building, dir);
    } catch (error) {
      await rm(building, { recursive: true, force: true });
      throw error;
    }
  }
  return samples;
}

let samples: Promise<Samples> | undefined;

/** The sample streams, made now if this machine has not made them before. */
export function ensureSamples(): Promise<Samples> {
  samples ??= generate();
  return samples;
}
