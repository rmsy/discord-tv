// Silicondust's free guide (C2, D27): read from the cache at the start, then
// downloaded once every 20 to 28 hours and put in `runtime.state.guide`.
// What is on is worked out from it by `core/guide.ts`.
import { join } from "node:path";
import type { Timestamp } from "@discord-tv/shared";
import type { Config } from "../config";
import {
  downloadDueAt,
  guideEndsAt,
  nextDownloadAt,
  retryAfterMs,
  type Guide,
} from "../core";
import type { Device } from "../device";
import type { Logger, Runtime } from "../runtime";
import { readCache, writeCache } from "./cache";
import { parseXmltv } from "./xmltv";

export interface GuideDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  /** For the fresh `DeviceAuth` each download needs: `device.discover()`. */
  device: Device;
}

/**
 * Keeps `runtime.state.guide` filled: from the cache on disk at the start,
 * then from a download every 20 to 28 hours (D27), with
 * `runtime.set({ guide })`. The routes read it there.
 */
export interface GuideModule {
  /** Resolves once the cache has been read. It does not wait for a download. */
  start: () => Promise<void>;
  /** Safe to call when `start` was not, or did not finish. */
  stop: () => Promise<void>;
}

export type CreateGuide = (deps: GuideDeps) => GuideModule;

/**
 * How long one download may take, on the real clock: Silicondust and the
 * device run in real time. The real one took under a second.
 */
export const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 1000;

/** A reply larger than this, unpacked, is refused. The real one is 4 MB. */
export const MAX_GUIDE_BYTES = 64 * 1024 * 1024;

/** The cache's name, inside `config.guideCacheDir`. */
export const CACHE_FILE = "guide.json";

/** Rejects with the signal's reason once it is aborted, if `work` has not settled. */
const untilAborted = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason as Error);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });

/** The reply's text, refused once it passes `MAX_GUIDE_BYTES`. */
async function readText(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  // Node types the body's chunks as `any`. They are bytes.
  const body = response.body as ReadableStream<Uint8Array> | null;
  if (!body) return text;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_GUIDE_BYTES) throw new Error("the guide is too large");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

export const createGuide: CreateGuide = ({ config, runtime, log, device }) => {
  const { clock } = runtime;
  const file = join(config.guideCacheDir, CACHE_FILE);
  /** One for each `start`, aborted by `stop`. Null while stopped. */
  let run: AbortController | null = null;
  let cancelNext: (() => void) | null = null;
  let downloading: Promise<void> | null = null;
  /** Failed downloads in a row, for the wait before the next try. */
  let failures = 0;

  const scheduleAt = (at: Timestamp): void => {
    cancelNext?.();
    cancelNext = clock.setTimeout(() => {
      cancelNext = null;
      download();
    }, at - clock.now());
  };

  /**
   * One download, with a `DeviceAuth` read from the device just before.
   * Nothing in here logs the address it is sent to, which carries it.
   */
  const fetchGuide = async (signal: AbortSignal): Promise<Guide> => {
    const downloadedAt = clock.now();
    const { DeviceAuth } = await untilAborted(device.discover(), signal);
    const url = new URL(config.guideUrl);
    url.searchParams.set("DeviceAuth", DeviceAuth);
    const response = await fetch(url, {
      // Silicondust refuses a client that does not take gzip.
      headers: { "Accept-Encoding": "gzip" },
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      ]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`the guide answered ${response.status}`);
    }
    const guide = parseXmltv(await readText(response), downloadedAt);
    // An empty reply must not replace a guide that has programmes.
    if (guideEndsAt(guide) === null) throw new Error("the guide is empty");
    return guide;
  };

  const download = (): void => {
    const mine = run;
    if (!mine || downloading) return;
    downloading = (async () => {
      try {
        const guide = await fetchGuide(mine.signal);
        if (mine.signal.aborted) return;
        failures = 0;
        const dueAt = nextDownloadAt(guide.downloadedAt, Math.random());
        runtime.set({ guide });
        log.info("guide_downloaded", {
          channels: Object.keys(guide.programmes).length,
          nextDownloadAt: new Date(dueAt).toISOString(),
        });
        scheduleAt(dueAt);
        try {
          await writeCache(file, { guide, nextDownloadAt: dueAt });
        } catch (error) {
          // The guide is still in use. A restart downloads it again.
          log.warn("guide_cache_write_failed", { error });
        }
      } catch (error) {
        if (mine.signal.aborted) return;
        // The guide in use, if any, stays.
        failures += 1;
        const retryInMs = retryAfterMs(failures);
        log.warn("guide_download_failed", { error, retryInMs });
        scheduleAt(clock.now() + retryInMs);
      } finally {
        downloading = null;
      }
    })();
  };

  return {
    async start() {
      if (run) return;
      const mine = (run = new AbortController());
      failures = 0;
      // A download a `stop` just ended has to settle first, or this run
      // would find it still on its way and never download.
      await downloading;
      const cached = await readCache(file).catch((error: unknown) => {
        log.warn("guide_cache_unreadable", { error });
        return null;
      });
      if (run !== mine) return;
      if (cached) runtime.set({ guide: cached.guide });
      const now = clock.now();
      const dueAt = downloadDueAt(cached?.nextDownloadAt ?? null, now);
      if (dueAt > now) scheduleAt(dueAt);
      else download();
    },
    async stop() {
      const mine = run;
      run = null;
      cancelNext?.();
      cancelNext = null;
      mine?.abort();
      // So that nothing is written once it has stopped.
      await downloading;
    },
  };
};
