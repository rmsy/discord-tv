// The transcode supervisor: one ffmpeg for each channel that is on, however
// many watch it (T1). It opens the channel's stream on the device, reads the
// audio tracks from its first bytes, pipes it into ffmpeg, says when the
// picture is ready to play, notices when it is not coming or stops coming
// (T7, D32), and leaves no process and no folder behind. Who may start a
// channel, and when one stops, is the watch route's to decide (ticket 30).
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChannelNumber } from "@discord-tv/shared";
import type { Config } from "../config";
import {
  audioPlaylist,
  ENTRY_PLAYLIST,
  FFMPEG_MASTER_PLAYLIST,
  ffmpegArgs,
  VIDEO_PLAYLIST,
  type LineupChannel,
} from "../core";
import { TuneError, type Device, type DeviceStream } from "../device";
import type { Logger, Runtime } from "../runtime";
import { labelTracks, masterPlaylist } from "./master-playlist";
import { createAudioTrackReader, type AudioTrack } from "./program-map";

/**
 * How long ffmpeg is given. These run on the real clock, not the runtime's,
 * because ffmpeg does (`Clock` in `server/runtime.ts`).
 */
export interface TranscodeTimeouts {
  /**
   * From the device's reply to a picture that is ready to play. A start can
   * fail without ffmpeg stopping, so this is what notices
   * (docs/findings/captions.md). A good start takes 5 to 6 seconds.
   */
  readyMs: number;
  /**
   * From the picture's last new segment to giving up on a channel that is
   * on (D32). Reception lost while a channel plays can leave the device's
   * connection open with nothing coming, or ffmpeg can hang without
   * exiting: either way the picture is frozen for everyone on it and its
   * tuner is held, so the run ends as no signal and the tuner is freed.
   */
  stalledMs: number;
  /** From asking ffmpeg to stop to ending it by force. */
  stopMs: number;
}

export const TRANSCODE_TIMEOUTS: TranscodeTimeouts = {
  readyMs: 20_000,
  stalledMs: 20_000,
  stopMs: 2_000,
};

/**
 * How many segments every playlist must list before a channel is ready: the
 * picture's, and each audio track's. With one, a page starts with nothing in
 * hand and can stall; three add two seconds to every start
 * (docs/findings/captions.md, "Tune request to first picture").
 */
export const READY_SEGMENTS = 2;

/** How often a starting channel's folder is looked at. */
const READY_POLL_MS = 100;

/** How often the picture's playlist of a channel that is on is looked at. */
const STALLED_POLL_MS = 1_000;

/**
 * How much of a stream is read for its program map table before giving up.
 * The table is in the first 50 KB and comes round several times a second.
 */
const PROBE_LIMIT_BYTES = 4 * 1024 * 1024;

/** How much of what ffmpeg last said is kept for the log. */
const FFMPEG_LOG_CHARACTERS = 2_000;

export interface TranscoderDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  device: Device;
  /** Shorter waits, for a test of an ffmpeg that does not deliver. */
  timeouts?: Partial<TranscodeTimeouts>;
}

/**
 * One start of one channel, to its end. A channel that fails and is started
 * again is another run, so whoever holds this object can tell the two apart:
 * what a run says is about that start alone.
 */
export interface ChannelRun {
  readonly channel: ChannelNumber;
  /**
   * Resolves once the channel is ready to play: every playlist lists
   * `READY_SEGMENTS` segments and `ENTRY_PLAYLIST` is written.
   *
   * Rejects when the run ends first, within a bounded time: the device's
   * own limit on a stream request, then `TRANSCODE_TIMEOUTS.readyMs`. By
   * then nothing is left of the run.
   *
   * @throws {TuneError} whose `code` is the contract's: "no_signal" and
   *   "all_tuners_busy" as the device said them, and "tune_failed" for
   *   anything else, a channel that is not in the lineup included.
   * @throws An `AbortError` when the run was stopped before it was ready.
   */
  readonly ready: Promise<void>;
  /**
   * The device's name for the tuner it gave this run, such as "tuner2", as
   * soon as the device has answered, which is well before `ready`. Null when
   * the device named none or the run ended first. Never rejects.
   *
   * It is what `tunerOpened` wants. That function cannot tell two requests
   * for one channel apart, so pass a name on only while this is still the
   * run you hold for the channel.
   */
  readonly tuner: Promise<string | null>;
  /**
   * Resolves once the run is over and nothing is left of it: no ffmpeg, no
   * folder, and its tuner free on the device. With the `TuneError` when it
   * ended by itself, while starting or once on: the device refused it, no
   * picture came in time, ffmpeg died or the device's stream ended, or,
   * once on, the picture stopped coming for `TRANSCODE_TIMEOUTS.stalledMs`
   * ("no_signal", D32). With null when it was stopped. Never rejects.
   */
  readonly ended: Promise<TuneError | null>;
  /**
   * The channel's own HLS folder while the run is ready to play, and null
   * before and after. `ENTRY_PLAYLIST` is in it, beside the playlists and
   * segments ffmpeg writes. ffmpeg deletes old segments as it goes, so a
   * file can vanish between being listed and being read.
   */
  folder: () => string | null;
  /**
   * Stops the run, starting or on. Its stream is closed at once, which frees
   * the tuner on the device. Resolves with `ended`. Safe to call twice, and
   * on a run that is over.
   */
  stop: () => Promise<void>;
}

export interface Transcoder {
  /**
   * Starts a channel, or joins it: for a channel that is starting or on this
   * gives the run it already has, so there is never a second ffmpeg. After a
   * run has ended, the channel's next start waits for what is left of it to
   * go, and is a new run.
   */
  start: (channel: ChannelNumber) => ChannelRun;
  /**
   * The run `start` would join: the channel's run while it is starting or
   * on, and null for a channel that is neither, a number the device does
   * not have included. Never starts anything.
   */
  run: (channel: ChannelNumber) => ChannelRun | null;
  /**
   * Stops every run as the server stops, and leaves no ffmpeg process and
   * no HLS folder behind. Safe to call when nothing was ever started. A
   * run started after it has ended already, as if stopped.
   */
  stop: () => Promise<void>;
}

export type CreateTranscoder = (deps: TranscoderDeps) => Transcoder;

/** Why a run that was stopped on purpose ended. */
const stoppedReason = (channel: ChannelNumber): DOMException =>
  new DOMException(`${channel} was stopped`, "AbortError");

/** A promise, and the two ways to settle it. Settling twice does nothing. */
function deferred<Value>(): {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: Value) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<Value>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * The device's stream never ends cleanly: reading it fails once it is
 * closed, by the device or by the run it belongs to being over.
 */
const STREAM_ENDED = "The device's stream ended";

/** The file's text, or null when it is not there yet. */
async function readIfThere(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

const segmentCount = (playlist: string): number =>
  playlist.split("\n").filter((line) => line.startsWith("#EXTINF:")).length;

/**
 * The newest segment a playlist lists, or null when it lists none. ffmpeg
 * deletes old segments as it adds new ones, so how many it lists stops
 * growing; the newest one's name is what changes.
 */
const newestSegment = (playlist: string | null): string | null =>
  playlist
    ?.split("\n")
    .findLast((line) => line !== "" && !line.startsWith("#")) ?? null;

/**
 * Waits until ffmpeg has written enough to play: its own master playlist,
 * and `READY_SEGMENTS` segments of the picture and of every audio track.
 *
 * @returns The text of ffmpeg's master playlist.
 */
async function ffmpegMasterWhenReady(
  dir: string,
  audioTrackCount: number,
  signal: AbortSignal,
): Promise<string> {
  const names = [
    FFMPEG_MASTER_PLAYLIST,
    VIDEO_PLAYLIST,
    ...Array.from({ length: audioTrackCount }, (_, track) =>
      audioPlaylist(track),
    ),
  ];
  for (;;) {
    const [master, ...playlists] = await Promise.all(
      names.map((name) => readIfThere(join(dir, name))),
    );
    if (
      master != null &&
      playlists.every(
        (text) => text !== null && segmentCount(text) >= READY_SEGMENTS,
      )
    ) {
      return master;
    }
    await sleep(READY_POLL_MS, undefined, { signal });
  }
}

/**
 * Watches the picture's playlist of a channel that is on, as long as it is
 * on, and says when it first finds a segment and each time it gains one.
 *
 * @param pollMs How often it is read.
 * @throws An `AbortError` once the run is over: it never returns.
 */
async function watchPicture(
  dir: string,
  pollMs: number,
  onNewSegment: () => void,
  signal: AbortSignal,
): Promise<never> {
  const playlist = join(dir, VIDEO_PLAYLIST);
  let newest: string | null = null;
  for (;;) {
    try {
      const now = newestSegment(await readIfThere(playlist));
      if (now !== newest) {
        newest = now;
        onNewSegment();
      }
    } catch {
      // A read that fails says nothing either way: the limit decides.
    }
    await sleep(pollMs, undefined, { signal });
  }
}

/**
 * Reads the stream until its program map table has gone by.
 *
 * @returns The channel's audio tracks, and every chunk read on the way:
 *   ffmpeg needs the stream from its first byte.
 */
async function readTracks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<{ tracks: AudioTrack[]; read: Uint8Array[] }> {
  const trackReader = createAudioTrackReader();
  const read: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < PROBE_LIMIT_BYTES) {
    const { done, value } = await reader.read().catch((cause: unknown) => {
      throw new TuneError("tune_failed", STREAM_ENDED, { cause });
    });
    if (done) throw new TuneError("tune_failed", STREAM_ENDED);
    read.push(value);
    bytes += value.length;
    const tracks = trackReader.push(value);
    if (tracks) return { tracks, read };
  }
  throw new TuneError(
    "tune_failed",
    `The stream's first ${bytes} bytes do not say what it carries`,
  );
}

export const createTranscoder: CreateTranscoder = ({
  config,
  log,
  device,
  timeouts: shorter,
}) => {
  const timeouts: TranscodeTimeouts = {
    readyMs: shorter?.readyMs ?? TRANSCODE_TIMEOUTS.readyMs,
    stalledMs: shorter?.stalledMs ?? TRANSCODE_TIMEOUTS.stalledMs,
    stopMs: shorter?.stopMs ?? TRANSCODE_TIMEOUTS.stopMs,
  };
  /** The last run of each channel, until nothing is left of it. */
  const runs = new Map<
    ChannelNumber,
    { run: ChannelRun; over: () => boolean }
  >();
  let stopped = false;

  /**
   * ffmpeg for one channel, reading the stream on its standard input.
   *
   * @param signal Ends a wait for ffmpeg to take more of the stream.
   * @param onEnd Called once ffmpeg is gone, however it went, with why in
   *   words.
   */
  const runFfmpeg = (
    args: string[],
    signal: AbortSignal,
    onEnd: (why: string) => void,
  ) => {
    const child = spawn(config.ffmpegPath, args, {
      stdio: ["pipe", "ignore", "pipe"],
    });
    // Listened for before anything else: with nobody listening, an ffmpeg
    // that could not be run would take the server down with it.
    let notRun: Error | null = null;
    child.on("error", (error) => {
      notRun ??= error;
    });
    // "close" comes after "exit", and also when ffmpeg could not be run.
    const gone = new Promise<void>((resolve) => {
      child.once("close", (status: number | null, killedBy: string | null) => {
        resolve();
        onEnd(
          notRun
            ? `ffmpeg could not be run: ${notRun.message}`
            : `ffmpeg stopped (${killedBy ?? `status ${status}`})`,
        );
      });
    });
    // A child that could not be given its pipes, as when the server is out
    // of file descriptors, has none.
    const { stdin, stderr } = child as Partial<typeof child>;
    // Its log has to be read, or ffmpeg waits for room to write a warning.
    let said = "";
    stderr?.setEncoding("utf8").on("data", (text: string) => {
      said = (said + text).slice(-FFMPEG_LOG_CHARACTERS);
    });
    // Writing to an ffmpeg that has gone fails. Its end is what is reported.
    stdin?.on("error", () => undefined);
    let stopping: Promise<void> | null = null;
    return {
      /**
       * Gives ffmpeg the stream's next bytes, and waits while it is behind.
       * Rejects once ffmpeg has stopped taking them, or the wait is ended.
       */
      write: async (chunk: Uint8Array): Promise<void> => {
        if (!stdin) throw new Error("ffmpeg has no input");
        if (!stdin.write(chunk)) await once(stdin, "drain", { signal });
      },
      /** The end of what ffmpeg wrote to its log. */
      said: () => said.trim(),
      /** Resolves once the process is gone. Safe to call twice. */
      stop: (): Promise<void> =>
        (stopping ??= (async () => {
          stdin?.destroy();
          child.kill("SIGTERM");
          const force = setTimeout(
            () => child.kill("SIGKILL"),
            timeouts.stopMs,
          );
          await gone;
          clearTimeout(force);
        })()),
    };
  };

  /** A run that ended before it began: nothing was started for it. */
  const endedRun = (
    channel: ChannelNumber,
    reason: TuneError | DOMException,
  ): ChannelRun => {
    const ready = Promise.reject<void>(reason);
    // Whoever asked is told. Nobody asking is not an error.
    ready.catch(() => undefined);
    return {
      channel,
      ready,
      tuner: Promise.resolve(null),
      ended: Promise.resolve(reason instanceof TuneError ? reason : null),
      folder: () => null,
      stop: () => Promise.resolve(),
    };
  };

  /**
   * Starts a channel once `after`, the end of its last run, has passed: two
   * ffmpegs never write one folder, and the device is not asked for a second
   * tuner while the first is still held.
   */
  const begin = (
    lineupChannel: LineupChannel,
    after: Promise<unknown>,
  ): { run: ChannelRun; over: () => boolean } => {
    const channel = lineupChannel.number;
    // The number is the registry's own, so it is safe to name a folder with.
    const dir = join(config.hlsDir, channel);
    // Aborted when the run is over, with why: a `TuneError` when it ended by
    // itself, anything else when it was stopped. Only the first reason
    // counts, and everything the run waits on ends with it.
    const ending = new AbortController();
    const { signal } = ending;
    const fail = (message: string, cause?: unknown): void =>
      ending.abort(new TuneError("tune_failed", message, { cause }));

    let on = false;
    const ready = deferred<void>();
    // Whoever asked is told. Nobody asking any more is not an error.
    ready.promise.catch(() => undefined);
    const tuner = deferred<string | null>();

    /** What the run holds, to be let go of when it is over. */
    const held: {
      madeDir?: true;
      stream?: DeviceStream;
      ffmpeg?: ReturnType<typeof runFfmpeg>;
      deadline?: NodeJS.Timeout;
    } = {};

    /**
     * Sends the stream to ffmpeg until one of them ends, which ends the run.
     *
     * @param alreadyRead Sent first, and emptied on the way: the pipe lasts
     *   as long as the channel is on and must not keep them.
     */
    const pipe = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      alreadyRead: Uint8Array[],
      ffmpeg: ReturnType<typeof runFfmpeg>,
    ): Promise<void> => {
      const next = async (): Promise<Uint8Array | undefined> =>
        alreadyRead.shift() ?? (await reader.read()).value;
      for (;;) {
        let chunk: Uint8Array | undefined;
        try {
          chunk = await next();
        } catch (error) {
          return fail(STREAM_ENDED, error);
        }
        if (!chunk) return fail(STREAM_ENDED);
        try {
          await ffmpeg.write(chunk);
        } catch {
          // ffmpeg has stopped taking the stream. Why is for its own end to
          // say, which this makes sure comes.
          return void ffmpeg.stop();
        }
      }
    };

    /**
     * Resolves once everything a ready channel needs is in its folder. Each
     * thing it takes is put in `held` before the next wait, so that the end
     * of the run finds it. It may finish on a run that has ended meanwhile:
     * the checks on the way only save work, and `live` is what decides.
     *
     * @returns When the device was asked, for the log.
     */
    const start = async (): Promise<number> => {
      await after;
      signal.throwIfAborted();
      // A folder left by a server that did not get to stop is cleared.
      held.madeDir = true;
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });

      const asked = performance.now();
      const stream = await device.openStream(channel, { signal });
      held.stream = stream;
      // The reply to a run that has ended meanwhile is not passed on.
      signal.throwIfAborted();
      tuner.resolve(stream.resource);
      held.deadline = setTimeout(
        () => fail(`No picture within ${timeouts.readyMs} ms of the stream`),
        timeouts.readyMs,
      );

      const reader = stream.body.getReader();
      const { tracks, read } = await readTracks(reader);
      if (tracks.length === 0) {
        throw new TuneError("tune_failed", "The stream has no audio track");
      }
      const args = ffmpegArgs({
        channel: lineupChannel,
        encoder: config.encoder,
        segmentSeconds: config.segmentSeconds,
        outputDir: dir,
        audioTrackCount: tracks.length,
      });
      // No ffmpeg for a run that is over.
      signal.throwIfAborted();
      const ffmpeg = runFfmpeg(args, signal, fail);
      held.ffmpeg = ffmpeg;
      log.info("transcode_started", { channel, audioTracks: tracks.length });
      void pipe(reader, read, ffmpeg);

      const text = masterPlaylist(
        labelTracks(tracks),
        await ffmpegMasterWhenReady(dir, tracks.length, signal),
      );
      if (text === null) {
        throw new TuneError(
          "tune_failed",
          "ffmpeg's master playlist does not describe the picture",
        );
      }
      // Moved into place whole, so a page never reads half of it.
      const entry = join(dir, ENTRY_PLAYLIST);
      await writeFile(`${entry}.tmp`, text);
      await rename(`${entry}.tmp`, entry);
      return asked;
    };

    /** The whole run. Resolves as `ChannelRun.ended` does. */
    const live = async (): Promise<TuneError | null> => {
      try {
        const asked = await start();
        // The one place a run becomes ready, and never one that has ended.
        signal.throwIfAborted();
        clearTimeout(held.deadline);
        on = true;
        ready.resolve();
        log.info("transcode_ready", {
          channel,
          ms: Math.round(performance.now() - asked),
        });
        // A picture that stops coming cannot be watched, and nothing shows
        // whether it will come back, so the tuner is let go of (D32).
        held.deadline = setTimeout(
          () =>
            ending.abort(
              new TuneError(
                "no_signal",
                `No new picture for ${timeouts.stalledMs} ms`,
              ),
            ),
          timeouts.stalledMs,
        );
        const { deadline } = held;
        await watchPicture(
          dir,
          // Often enough that a new segment is seen well before the limit.
          Math.min(STALLED_POLL_MS, timeouts.stalledMs / 4),
          () => deadline.refresh(),
          signal,
        );
      } catch (error) {
        if (signal.aborted) {
          // Its end already says why.
        } else if (error instanceof TuneError) {
          ending.abort(error);
        } else {
          log.error("transcode_start_failed", { channel, error });
          fail(`${channel} did not start`, error);
        }
      }

      tuner.resolve(null);
      clearTimeout(held.deadline);
      try {
        // Closing the stream frees the tuner on the device at once.
        held.stream?.close();
        await held.ffmpeg?.stop();
        if (held.madeDir) await rm(dir, { recursive: true, force: true });
      } catch (error) {
        log.error("transcode_cleanup_failed", { channel, error });
      }

      const reason: unknown = signal.reason;
      ready.reject(reason);
      if (!(reason instanceof TuneError)) {
        log.info("transcode_stopped", { channel });
        return null;
      }
      log.warn("transcode_failed", {
        channel,
        code: reason.code,
        reason: reason.message,
        deviceError: reason.deviceError ?? undefined,
        ffmpeg: held.ffmpeg?.said() || undefined,
      });
      return reason;
    };

    const over = live();
    return {
      over: () => signal.aborted,
      run: {
        channel,
        ready: ready.promise,
        tuner: tuner.promise,
        ended: over,
        folder: () => (on && !signal.aborted ? dir : null),
        stop: async () => {
          ending.abort(stoppedReason(channel));
          await over;
        },
      },
    };
  };

  /** The channel's run while it is starting or on: what a start joins. */
  const current = (channel: ChannelNumber): ChannelRun | null => {
    const last = runs.get(channel);
    return last && !last.over() ? last.run : null;
  };

  return {
    start(channel) {
      if (stopped) return endedRun(channel, stoppedReason(channel));
      const joined = current(channel);
      if (joined) return joined;
      // Only a channel of the registry is started, and by its entry there.
      const lineupChannel = device.channel(channel);
      if (!lineupChannel) {
        const reason = new TuneError(
          "tune_failed",
          `${JSON.stringify(channel)} is not a channel friends can watch`,
        );
        log.warn("transcode_failed", {
          channel,
          code: reason.code,
          reason: reason.message,
        });
        return endedRun(channel, reason);
      }
      const after = runs.get(channel)?.run.ended ?? Promise.resolve();
      const next = begin(lineupChannel, after);
      runs.set(channel, next);
      void next.run.ended.then(() => {
        if (runs.get(channel) === next) runs.delete(channel);
      });
      return next.run;
    },

    run: current,

    async stop() {
      stopped = true;
      await Promise.all([...runs.values()].map(({ run }) => run.stop()));
    },
  };
};
