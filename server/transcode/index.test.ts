import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ChannelNumber } from "@discord-tv/shared";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { loadConfig, type Config } from "../config";
import {
  audioPlaylist,
  ENTRY_PLAYLIST,
  FFMPEG_MASTER_PLAYLIST,
  ffmpegArgs,
  filterLineup,
  VIDEO_PLAYLIST,
  type DeviceLineupEntry,
  type LineupChannel,
} from "../core";
import {
  createDevice,
  TuneError,
  tunerInUse,
  type DeviceStream,
  type DeviceTimeouts,
} from "../device";
import { createRuntime } from "../runtime";
import {
  ensureSamples,
  fixture,
  startFakeDevice,
  type FakeDevice,
} from "../testing";
import { captureLog, type CapturedLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import {
  createTranscoder,
  READY_SEGMENTS,
  type ChannelRun,
  type Transcoder,
  type TranscodeTimeouts,
} from "./index";

const run = promisify(execFile);

/**
 * No channel is written down here: the ones these tests start are picked
 * from the lineup ticket 1 captured. The fake plays the two track sample
 * for an MPEG-2 channel and the one track sample for an H.264 one.
 */
const WATCHABLE = filterLineup(
  JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[],
);
const [MPEG2, OTHER_MPEG2] = WATCHABLE.filter(
  (channel) => channel.videoCodec === "MPEG2",
) as [LineupChannel, LineupChannel];
const H264 = WATCHABLE.find((channel) => channel.videoCodec === "H264")!;

/** Long enough for ffmpeg to write two segments on a busy machine. */
const START_MS = 60_000;

/** A supervisor on a fake device of its own, with a folder of its own. */
interface Bench {
  fake: FakeDevice;
  config: Config;
  transcoder: Transcoder;
  logged: CapturedLog;
  /** Every stream the supervisor has opened on the device. */
  streams: DeviceStream[];
  /** The channel's own folder, on or not. */
  dir: (channel: LineupChannel) => string;
  /** Every ffmpeg writing into this bench's folder: its id and command. */
  ffmpegs: () => Promise<{ pid: number; command: string }[]>;
  /** The channels the fake device has a tuner on. */
  tunersInUse: () => (string | undefined)[];
  stop: () => Promise<void>;
}

const benches: Bench[] = [];

async function bench(
  options: {
    config?: Partial<Config>;
    timeouts?: Partial<TranscodeTimeouts>;
    deviceTimeouts?: Partial<DeviceTimeouts>;
    /**
     * What the supervisor is given in place of each stream as the device
     * gives it, before it is read.
     */
    wrapStream?: (stream: DeviceStream) => DeviceStream;
  } = {},
): Promise<Bench> {
  const fake = await startFakeDevice();
  const folder = await mkdtemp(join(tmpdir(), "discord-tv-transcode-"));
  const clock = new FakeClock();
  const logged = captureLog(clock);
  const config: Config = {
    ...loadConfig({
      PASSCODE: "not used here",
      DEVICE_URL: fake.url,
      DEVICE_STREAM_URL: fake.streamUrl,
      ENCODER: "x264",
      HLS_DIR: join(folder, "hls"),
    }),
    ...options.config,
  };
  const runtime = createRuntime({
    clock,
    log: logged.log,
    sessions: config.sessions,
  });
  const device = createDevice({
    config,
    runtime,
    log: logged.log,
    timeouts: options.deviceTimeouts,
  });
  await device.start();
  const streams: DeviceStream[] = [];
  const transcoder = createTranscoder({
    config,
    runtime,
    log: logged.log,
    // The real device, with every stream it opens kept for the test.
    device: {
      ...device,
      openStream: async (...asked) => {
        const opened = await device.openStream(...asked);
        const stream = options.wrapStream?.(opened) ?? opened;
        streams.push(stream);
        return stream;
      },
    },
    timeouts: options.timeouts,
  });

  const made: Bench = {
    fake,
    config,
    transcoder,
    logged,
    streams,
    dir: (channel) => join(config.hlsDir, channel.number),
    ffmpegs: async () => {
      const { stdout } = await run("ps", ["-Awwo", "pid=,args="]);
      return stdout
        .split("\n")
        .filter((line) => line.includes(config.hlsDir))
        .map((line) => {
          const [, pid = "", command = ""] =
            /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
          return { pid: Number(pid), command };
        });
    },
    tunersInUse: () =>
      fake
        .tuners()
        .filter(tunerInUse)
        .map((tuner) => tuner.VctNumber),
    stop: async () => {
      await transcoder.stop();
      await device.stop();
      await fake.stop();
      await rm(folder, { recursive: true, force: true });
    },
  };
  benches.push(made);
  return made;
}

/** A tuner is free a moment after its connection closes. */
const tunersFree = (made: Bench): Promise<void> =>
  vi.waitFor(() => expect(made.tunersInUse()).toEqual([]));

/** Nothing is left of a channel: no ffmpeg, no folder, no tuner. */
async function expectNothingLeft(
  made: Bench,
  channel: LineupChannel,
): Promise<void> {
  expect(await made.ffmpegs()).toEqual([]);
  expect(existsSync(made.dir(channel))).toBe(false);
  await tunersFree(made);
}

const tuneError = (code: TuneError["code"]) =>
  expect.objectContaining({ name: "TuneError", code }) as unknown;

const stopped = expect.objectContaining({ name: "AbortError" }) as unknown;

/**
 * A run that ended by itself, as a failed tune unless told otherwise: the
 * run says so, the log says why, and nothing is left of the channel.
 *
 * @param expected.reason What the log gives as the reason, when the test
 *   knows it.
 */
async function expectFailed(
  made: Bench,
  channel: LineupChannel,
  started: ChannelRun,
  expected: { code?: TuneError["code"]; reason?: unknown } = {},
): Promise<void> {
  const { code = "tune_failed", reason } = expected;
  expect(await started.ended).toEqual(tuneError(code));
  expect(made.logged.entries().at(-1)).toMatchObject({
    level: "warn",
    event: "transcode_failed",
    channel: channel.number,
    code,
    ...(reason === undefined ? {} : { reason }),
  });
  expect(started.folder()).toBeNull();
  await expectNothingLeft(made, channel);
}

const segmentsListed = (playlist: string): string[] =>
  playlist.split("\n").filter((line) => line.endsWith(".ts"));

/** Each audio track the playlist lists: its label and its language. */
const tracksListed = (playlist: string): (string | undefined)[][] =>
  playlist
    .split("\n")
    .filter((line) => line.startsWith("#EXT-X-MEDIA:"))
    .map((line) => [
      /NAME="([^"]*)"/.exec(line)?.[1],
      /LANGUAGE="([^"]*)"/.exec(line)?.[1],
    ]);

/** Folders of stand-ins for ffmpeg, removed after the tests. */
const standIns: string[] = [];

/** What ffmpeg writes as its master playlist, to the line the server reads. */
const FFMPEG_MASTER = [
  "#EXTM3U",
  '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,AUDIO="group_aud"',
  VIDEO_PLAYLIST,
  "",
].join("\n");

/**
 * A stand-in for ffmpeg that writes a picture's playlist and one for each
 * audio track, with a new segment every `everyMs`, listing the newest two as
 * ffmpeg does. After `segments` of them it stops writing and stops reading
 * the stream, as a hung ffmpeg would, and stays until it is ended.
 *
 * @returns Its path, to be given as `ffmpegPath`.
 */
async function stallingFfmpeg(options: {
  segments: number;
  everyMs: number;
}): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "discord-tv-stand-in-"));
  standIns.push(folder);
  const path = join(folder, "ffmpeg.mjs");
  await writeFile(
    path,
    `#!/usr/bin/env node
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
// The last is where each playlist goes, as ".../%v/index.m3u8".
const where = args.at(-1);
const dir = dirname(dirname(where));
// "v:0,agroup:aud a:0,agroup:aud,default:yes a:1,agroup:aud": one per word.
const playlists = after("-var_stream_map")
  .split(" ")
  .map((_, at) => where.replace("%v", String(at)));
for (const path of playlists) mkdirSync(dirname(path), { recursive: true });
writeFileSync(
  join(dir, ${JSON.stringify(FFMPEG_MASTER_PLAYLIST)}),
  ${JSON.stringify(FFMPEG_MASTER)},
);
let written = 0;
const write = () => {
  const listed = [written - 1, written].filter((n) => n >= 0);
  const text = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-MEDIA-SEQUENCE:" + listed[0],
    ...listed.flatMap((n) => ["#EXTINF:2.0,", "seg_" + String(n).padStart(5, "0") + ".ts"]),
    "",
  ].join("\\n");
  for (const path of playlists) {
    writeFileSync(path + ".tmp", text);
    renameSync(path + ".tmp", path);
  }
  written += 1;
  if (written < ${options.segments}) setTimeout(write, ${options.everyMs});
  else process.stdin.pause();
};
process.stdin.resume();
write();
setInterval(() => undefined, 60_000);
`,
  );
  await chmod(path, 0o755);
  return path;
}

/**
 * A stream that can be made to go quiet: the device's connection stays
 * open, and nothing more reaches the supervisor.
 */
function quietable(): {
  wrapStream: (stream: DeviceStream) => DeviceStream;
  quiet: () => void;
} {
  let quiet = false;
  return {
    wrapStream: (stream) => ({
      ...stream,
      body: stream.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform: (chunk, passOn) => {
            if (!quiet) passOn.enqueue(chunk);
          },
        }),
      ),
    }),
    quiet: () => {
      quiet = true;
    },
  };
}

beforeAll(() => ensureSamples(), 120_000);
afterAll(async () => {
  await Promise.all(benches.map((made) => made.stop()));
  await Promise.all(
    standIns.map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

describe("a channel, from start to stop", () => {
  let made: Bench;
  let started: ChannelRun;
  let entry: string;

  beforeAll(async () => {
    made = await bench();
    // What a server that did not get to stop would have left behind.
    await mkdir(join(made.dir(MPEG2), "0"), { recursive: true });
    await writeFile(join(made.dir(MPEG2), "0", "seg_99999.ts"), "left behind");
    started = made.transcoder.start(MPEG2.number);
    expect(started.folder()).toBeNull();
    await started.ready;
    entry = await readFile(join(made.dir(MPEG2), ENTRY_PLAYLIST), "utf8");
  }, START_MS);

  test("the stream comes from the device, on one tuner, and the run says which", async () => {
    expect(made.tunersInUse()).toEqual([MPEG2.number]);
    expect(made.streams).toHaveLength(1);
    expect(await started.tuner).toMatch(/^tuner\d$/);
    expect(await started.tuner).toBe(made.streams[0]!.resource);
  });

  test("ffmpeg runs with ticket 14's arguments, told how many audio tracks the stream has", async () => {
    const [ffmpeg, ...others] = await made.ffmpegs();
    expect(others).toEqual([]);
    expect(ffmpeg!.command).toBe(
      [
        made.config.ffmpegPath,
        ...ffmpegArgs({
          channel: MPEG2,
          encoder: "x264",
          segmentSeconds: made.config.segmentSeconds,
          outputDir: made.dir(MPEG2),
          audioTrackCount: 2,
        }),
      ].join(" "),
    );
  });

  test("it is ready once the picture and every audio track have enough segments", async () => {
    expect(started.folder()).toBe(made.dir(MPEG2));
    for (const name of [VIDEO_PLAYLIST, audioPlaylist(0), audioPlaylist(1)]) {
      const playlist = await readFile(join(made.dir(MPEG2), name), "utf8");
      const segments = segmentsListed(playlist);
      expect(segments.length).toBeGreaterThanOrEqual(READY_SEGMENTS);
      // Each is there to be played.
      expect(existsSync(join(made.dir(MPEG2), name, "..", segments[0]!))).toBe(
        true,
      );
    }
  });

  test("the two track sample gives a master playlist with both tracks labelled", async () => {
    expect(tracksListed(entry)).toEqual([
      ["English", "en"],
      ["Spanish", "es"],
    ]);
    // The picture's line is ffmpeg's own, with this run's size and codecs.
    const ffmpegMaster = await readFile(
      join(made.dir(MPEG2), FFMPEG_MASTER_PLAYLIST),
      "utf8",
    );
    const picture = ffmpegMaster
      .split("\n")
      .find((line) => line.startsWith("#EXT-X-STREAM-INF:"));
    expect(picture).toMatch(/RESOLUTION=704x480.*AUDIO="group_aud"/);
    expect(entry.split("\n").slice(-3)).toEqual([picture, VIDEO_PLAYLIST, ""]);
  });

  test("what an earlier server left in the folder is gone", () => {
    expect(existsSync(join(made.dir(MPEG2), "0", "seg_99999.ts"))).toBe(false);
  });

  test("starting it again joins it: the same run, one ffmpeg and one tuner", async () => {
    expect(made.transcoder.start(MPEG2.number)).toBe(started);
    expect(await made.ffmpegs()).toHaveLength(1);
    expect(made.streams).toHaveLength(1);
    expect(made.tunersInUse()).toEqual([MPEG2.number]);
  });

  test("stopping it leaves no ffmpeg, no folder and no tuner, and is not a failure", async () => {
    await started.stop();
    expect(started.folder()).toBeNull();
    expect(await started.ended).toBeNull();
    await expectNothingLeft(made, MPEG2);
    expect(made.logged.entries().at(-1)).toMatchObject({
      level: "info",
      event: "transcode_stopped",
      channel: MPEG2.number,
    });
    // And once more does no harm.
    await started.stop();
  });
});

describe("a channel that does not start", () => {
  let made: Bench;
  beforeAll(async () => {
    made = await bench();
  });

  test.each([
    ["no-signal", "no_signal"],
    ["tune-failed", "tune_failed"],
    ["dropped", "tune_failed"],
  ] as const)(
    "a channel the device answers with %s is reported as %s",
    async (reception, code) => {
      made.fake.setReception(MPEG2.number, reception);
      const started = made.transcoder.start(MPEG2.number);
      await expect(started.ready).rejects.toEqual(tuneError(code));
      expect(await started.tuner).toBeNull();
      await expectFailed(made, MPEG2, started, { code });
      made.fake.reset();
    },
  );

  test("the device saying every tuner is in use is passed on", async () => {
    for (const channel of WATCHABLE.slice(0, made.fake.tuners().length)) {
      made.fake.useAtHome(channel.number);
    }
    const started = made.transcoder.start(OTHER_MPEG2.number);
    await expect(started.ready).rejects.toEqual(tuneError("all_tuners_busy"));
    expect(await started.ended).toEqual(tuneError("all_tuners_busy"));
    expect(existsSync(made.dir(OTHER_MPEG2))).toBe(false);
    made.fake.reset();
  });

  test.each(["999.9", "..", "../beside", ""])(
    "%j, which is no channel friends can watch, fails and touches no folder",
    async (number: ChannelNumber) => {
      // What a number read as a path would reach.
      const beside = join(made.config.hlsDir, "..", "beside");
      const kept = [join(beside, "kept"), join(made.config.hlsDir, "kept")];
      await mkdir(beside, { recursive: true });
      await mkdir(made.config.hlsDir, { recursive: true });
      await Promise.all(kept.map((path) => writeFile(path, "kept")));
      const asked = made.streams.length;

      const started = made.transcoder.start(number);
      await expect(started.ready).rejects.toEqual(tuneError("tune_failed"));
      expect(await started.ended).toEqual(tuneError("tune_failed"));
      expect(await started.tuner).toBeNull();
      await started.stop();
      expect(kept.map((path) => existsSync(path))).toEqual([true, true]);
      expect(await readdir(made.config.hlsDir)).toEqual(["kept"]);
      expect(made.streams).toHaveLength(asked);
      await rm(join(made.config.hlsDir, "kept"));
    },
  );

  test("a device that never answers is given up on within its own limit", async () => {
    const quick = await bench({ deviceTimeouts: { streamMs: 200 } });
    quick.fake.setReception(MPEG2.number, "silent");
    const started = quick.transcoder.start(MPEG2.number);
    await expect(started.ready).rejects.toEqual(tuneError("tune_failed"));
    await expectFailed(quick, MPEG2, started);
  });

  test("a stream that ends before it says what it carries is a failed tune, not a fault of the server", async () => {
    const dropped = await bench({
      wrapStream: (stream) => {
        stream.close();
        return stream;
      },
    });
    const started = dropped.transcoder.start(MPEG2.number);
    await expect(started.ready).rejects.toEqual(tuneError("tune_failed"));
    await expectFailed(dropped, MPEG2, started, {
      reason: "The device's stream ended",
    });
    expect(
      dropped.logged.entries().filter((entry) => entry.level === "error"),
    ).toEqual([]);
  });

  test("no picture in time is a failed tune, and ffmpeg is ended", async () => {
    // Too short for ffmpeg to write a segment, long enough for it to start.
    const quick = await bench({ timeouts: { readyMs: 500 } });
    const started = quick.transcoder.start(MPEG2.number);
    await expect(started.ready).rejects.toEqual(tuneError("tune_failed"));
    // ffmpeg was run, and then given up on.
    expect(
      quick.logged
        .entries()
        .map((entry) => String(entry.event))
        .filter((event) => event.startsWith("transcode_")),
    ).toEqual(["transcode_started", "transcode_failed"]);
    await expectFailed(quick, MPEG2, started, {
      reason: "No picture within 500 ms of the stream",
    });
  });

  test.each([
    [
      "that cannot be run",
      "/no/such/folder/ffmpeg",
      expect.stringContaining("ffmpeg could not be run") as unknown,
    ],
    // `false` reads nothing, writes nothing and exits with status 1.
    ["that stops before a picture", "false", "ffmpeg stopped (status 1)"],
  ])("an ffmpeg %s is a failed tune", async (_, ffmpegPath, reason) => {
    const broken = await bench({ config: { ffmpegPath } });
    const started = broken.transcoder.start(MPEG2.number);
    await expect(started.ready).rejects.toEqual(tuneError("tune_failed"));
    await expectFailed(broken, MPEG2, started, { reason });
  });
});

// Each of these waits about five seconds for ffmpeg's first segments, and
// each has a bench of its own, so they wait together.
describe.concurrent("channels started at the same time", () => {
  test(
    "the one track sample gives a master playlist with one track",
    async () => {
      // A limit given as nothing is the usual one, not no time at all.
      const made = await bench({
        timeouts: { readyMs: undefined, stopMs: undefined },
      });
      const started = made.transcoder.start(H264.number);
      await started.ready;
      const entry = await readFile(
        join(made.dir(H264), ENTRY_PLAYLIST),
        "utf8",
      );
      expect(tracksListed(entry)).toEqual([["English", "en"]]);
      expect(entry).toMatch(/RESOLUTION=640x360/);
      expect(existsSync(join(made.dir(H264), audioPlaylist(1)))).toBe(false);
      await started.stop();
    },
    START_MS,
  );

  test(
    "a run stopped before the device answers passes nothing on, and the channel starts again",
    async () => {
      const made = await bench();
      made.fake.setTiming({ tuneMs: 300 });
      const abandoned = made.transcoder.start(MPEG2.number);
      // The device has been asked, and has not answered.
      await vi.waitFor(() =>
        expect(made.tunersInUse()).toEqual([MPEG2.number]),
      );
      const stopping = abandoned.stop();
      // Asked for again at once, as a page that changed its mind would.
      const wanted = made.transcoder.start(MPEG2.number);
      expect(wanted).not.toBe(abandoned);

      await expect(abandoned.ready).rejects.toEqual(stopped);
      expect(await abandoned.tuner).toBeNull();
      expect(await abandoned.ended).toBeNull();
      await stopping;

      // One reply was passed on: the second run's.
      await wanted.ready;
      expect(made.streams).toHaveLength(1);
      expect(await wanted.tuner).toBe(made.streams[0]!.resource);
      expect(await made.ffmpegs()).toHaveLength(1);
      expect(made.tunersInUse()).toEqual([MPEG2.number]);
      await wanted.stop();
      await expectNothingLeft(made, MPEG2);
    },
    START_MS,
  );

  test(
    "a killed ffmpeg is reported, and nothing is left of the channel",
    async () => {
      const made = await bench();
      const started = made.transcoder.start(MPEG2.number);
      await started.ready;
      const [ffmpeg] = await made.ffmpegs();
      process.kill(ffmpeg!.pid, "SIGKILL");
      await expectFailed(made, MPEG2, started, {
        reason: "ffmpeg stopped (SIGKILL)",
      });
      // It was ready, and stays so for whoever asked before it died.
      await started.ready;
    },
    START_MS,
  );

  test(
    "the device's stream ending is reported the same way",
    async () => {
      const made = await bench();
      const started = made.transcoder.start(H264.number);
      await started.ready;
      made.streams[0]!.close();
      await expectFailed(made, H264, started, {
        reason: "The device's stream ended",
      });
    },
    START_MS,
  );

  test(
    "a channel whose picture stops coming ends as no signal once it has had no new segment for a while",
    async () => {
      // Fifteen segments, 200 ms apart: the playlists list two from the
      // second on, so only the newest one's name says the picture is still
      // coming.
      const made = await bench({
        config: {
          ffmpegPath: await stallingFfmpeg({ segments: 15, everyMs: 200 }),
        },
        timeouts: { stalledMs: 2_000 },
      });
      const asked = performance.now();
      const started = made.transcoder.start(MPEG2.number);
      await started.ready;
      expect(started.folder()).toBe(made.dir(MPEG2));

      await expectFailed(made, MPEG2, started, {
        code: "no_signal",
        reason: "No new picture for 2000 ms",
      });
      // Its last segment came 2.8 s after the stand-in began at the
      // earliest, and two seconds went by with none after that.
      expect(performance.now() - asked).toBeGreaterThanOrEqual(4_500);
      // It was ready, and stays so for whoever asked before it stopped.
      await started.ready;
    },
    START_MS,
  );

  test(
    "a playlist that cannot be read leaves the limit to stop the channel",
    async () => {
      const made = await bench({
        config: {
          ffmpegPath: await stallingFfmpeg({ segments: 2, everyMs: 100 }),
        },
        timeouts: { stalledMs: 1_000 },
      });
      const started = made.transcoder.start(MPEG2.number);
      await started.ready;
      // Reading a folder fails, and not because it is not there.
      const playlist = join(made.dir(MPEG2), VIDEO_PLAYLIST);
      await rm(playlist);
      await mkdir(playlist);
      await expectFailed(made, MPEG2, started, {
        code: "no_signal",
        reason: "No new picture for 1000 ms",
      });
    },
    START_MS,
  );

  test(
    "a device that goes quiet and keeps the connection open ends the channel as no signal",
    async () => {
      const { wrapStream, quiet } = quietable();
      const made = await bench({ wrapStream, timeouts: { stalledMs: 2_000 } });
      const started = made.transcoder.start(H264.number);
      await started.ready;
      quiet();
      await expectFailed(made, H264, started, {
        code: "no_signal",
        reason: "No new picture for 2000 ms",
      });
    },
    START_MS,
  );

  test(
    "stopping the server leaves no ffmpeg and no folder, whatever each channel was doing",
    async () => {
      const made = await bench();
      const on = [MPEG2, H264].map(({ number }) =>
        made.transcoder.start(number),
      );
      await Promise.all(on.map((started) => started.ready));
      // A third is still starting when the server stops.
      const starting = made.transcoder.start(OTHER_MPEG2.number);
      await vi.waitFor(
        async () => expect(await made.ffmpegs()).toHaveLength(3),
        { timeout: 10_000 },
      );

      await made.transcoder.stop();
      await expect(starting.ready).rejects.toEqual(stopped);
      expect(await made.ffmpegs()).toEqual([]);
      expect(await readdir(made.config.hlsDir)).toEqual([]);
      await tunersFree(made);
      // Stopped, not failed.
      for (const started of [...on, starting]) {
        expect(await started.ended).toBeNull();
      }

      // Nothing starts once it has stopped, and stopping twice is safe.
      const late = made.transcoder.start(MPEG2.number);
      await expect(late.ready).rejects.toEqual(stopped);
      expect(await late.ended).toBeNull();
      await made.transcoder.stop();
      expect(await made.ffmpegs()).toEqual([]);
      expect(await readdir(made.config.hlsDir)).toEqual([]);
    },
    START_MS,
  );
});

describe.concurrent("looking a channel up", () => {
  test("a channel that is not on is looked up without starting anything", async () => {
    const made = await bench();
    // Not in the lineup, nor written like a channel at all.
    const unknown = ["0.0", "..", ""];
    expect(WATCHABLE.map(({ number }) => number)).not.toContain("0.0");
    for (const channel of [MPEG2.number, H264.number, ...unknown]) {
      expect(made.transcoder.run(channel)).toBeNull();
    }
    // Whatever a start would have begun has had time to show.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await made.ffmpegs()).toEqual([]);
    expect(made.streams).toEqual([]);
    expect(made.tunersInUse()).toEqual([]);
    expect(existsSync(made.config.hlsDir)).toBe(false);
  });

  test(
    "it gives the run while the channel starts and while it is on, and nothing from the moment it is stopped",
    async () => {
      const made = await bench();
      const started = made.transcoder.start(MPEG2.number);
      expect(made.transcoder.run(MPEG2.number)).toBe(started);
      expect(made.transcoder.run(OTHER_MPEG2.number)).toBeNull();
      await started.ready;
      const on = made.transcoder.run(MPEG2.number);
      expect(on).toBe(started);
      expect(on?.folder()).toBe(made.dir(MPEG2));
      // One ffmpeg and one tuner, as before it was looked up.
      expect(await made.ffmpegs()).toHaveLength(1);
      expect(made.tunersInUse()).toEqual([MPEG2.number]);

      // Before what is left of it has gone.
      const stopping = started.stop();
      expect(made.transcoder.run(MPEG2.number)).toBeNull();
      await stopping;
      expect(made.transcoder.run(MPEG2.number)).toBeNull();
      await expectNothingLeft(made, MPEG2);
    },
    START_MS,
  );

  test(
    "it gives nothing for a channel that ended by itself, and the next start's run after it",
    async () => {
      const made = await bench();
      const first = made.transcoder.start(MPEG2.number);
      await first.ready;
      const [ffmpeg] = await made.ffmpegs();
      process.kill(ffmpeg!.pid, "SIGKILL");
      await expectFailed(made, MPEG2, first, {
        reason: "ffmpeg stopped (SIGKILL)",
      });
      expect(made.transcoder.run(MPEG2.number)).toBeNull();

      const second = made.transcoder.start(MPEG2.number);
      expect(second).not.toBe(first);
      expect(made.transcoder.run(MPEG2.number)).toBe(second);
      await second.ready;
      expect(made.transcoder.run(MPEG2.number)).toBe(second);
    },
    START_MS,
  );

  test(
    "it gives nothing once the server has stopped",
    async () => {
      const made = await bench();
      const started = made.transcoder.start(H264.number);
      await started.ready;
      const stopping = made.transcoder.stop();
      expect(made.transcoder.run(H264.number)).toBeNull();
      await stopping;
      // A start after the stop has ended already, and is not looked up.
      made.transcoder.start(H264.number);
      expect(made.transcoder.run(H264.number)).toBeNull();
    },
    START_MS,
  );
});

test("stopping a server that never started a channel does nothing", async () => {
  const made = await bench();
  await made.transcoder.stop();
  expect(existsSync(made.config.hlsDir)).toBe(false);
});
