// Keeps the guide in the server's state: read from disk at the start, then
// downloaded from Silicondust once every 20 to 28 hours (C2, D27). The
// parsing is in xmltv.ts, the file on disk in cache.ts, and what the guide
// answers in ../core/guide.ts.
import { join } from "node:path";
import type { Timestamp } from "@discord-tv/shared";
import type { Config } from "../config";
import {
  guideDueAt,
  guideEndsAt,
  guideRetryDelayMs,
  type Guide,
} from "../core";
import type { Device } from "../device";
import type { Logger, Runtime } from "../runtime";
import { readGuideCache, writeGuideCache } from "./cache";
import { parseXmltv } from "./xmltv";

export interface GuideDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  /** For the fresh `DeviceAuth` each download needs: `device.discover()`. */
  device: Device;
  /**
   * Picks the moment of the next download between the 20 and the 28 hours.
   * `Math.random` unless a test says otherwise.
   */
  random?: () => number;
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

/** The cached guide's name inside `config.guideCacheDir`. */
export const GUIDE_CACHE_FILE = "guide.json";

/**
 * How long one download may take, on the real clock. The guide is about half
 * a megabyte on the wire and took under a second (`docs/findings/device.md`).
 */
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** Rejects as soon as `signal` aborts, whatever `promise` is still doing. */
async function unlessAborted<Value>(
  promise: Promise<Value>,
  signal: AbortSignal,
): Promise<Value> {
  signal.throwIfAborted();
  let abort = (): void => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason as Error);
  });
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

const iso = (time: Timestamp | null): string | null =>
  time === null ? null : new Date(time).toISOString();

export const createGuide: CreateGuide = ({
  config,
  runtime,
  log,
  device,
  random = Math.random,
}) => {
  const { clock } = runtime;
  const cacheFile = join(config.guideCacheDir, GUIDE_CACHE_FILE);
  /** Aborted by `stop`. Null when not started. */
  let stopper: AbortController | null = null;
  /** The downloads, one after the other until stopped. It never rejects. */
  let downloads: Promise<void> = Promise.resolve();

  /**
   * Resolves at `at` on the server's clock, or at once when that moment has
   * passed. Rejects when stopped, and leaves nothing waiting on the clock.
   */
  const until = async (at: Timestamp, stopped: AbortSignal): Promise<void> => {
    stopped.throwIfAborted();
    const wait = at - clock.now();
    if (wait <= 0) return;
    log.info("guide_next_download", { at: iso(at) });
    let cancel = (): void => {};
    const due = new Promise<void>((resolve) => {
      cancel = clock.setTimeout(resolve, wait);
    });
    try {
      await unlessAborted(due, stopped);
    } finally {
      cancel();
    }
  };

  const download = async (stopped: AbortSignal): Promise<Guide> => {
    // Read from the device for every download, because it changes (D27).
    // It goes into the address below and nowhere else.
    const { DeviceAuth } = await unlessAborted(device.discover(), stopped);
    const address = new URL(config.guideUrl);
    address.searchParams.set("DeviceAuth", DeviceAuth);
    // fetch asks for gzip, which Silicondust requires, and unpacks it.
    const response = await fetch(address, {
      signal: AbortSignal.any([
        stopped,
        AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      ]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The guide answered ${response.status}`);
    }
    return parseXmltv(await response.text(), clock.now());
  };

  /**
   * Downloads the guide whenever it is due, for as long as the server runs.
   * It ends only by rejecting, when stopped.
   *
   * @param cached The guide read from disk, which says when the first
   *   download is due: at once when there is none.
   */
  const keepFresh = async (
    stopped: AbortSignal,
    cached: Guide | null,
  ): Promise<never> => {
    let dueAt = guideDueAt(cached, clock.now(), random());
    let failures = 0;
    for (;;) {
      await until(dueAt, stopped);
      try {
        const guide = await download(stopped);
        stopped.throwIfAborted();
        runtime.set({ guide });
        log.info("guide_downloaded", {
          channels: Object.keys(guide.programmes).length,
          endsAt: iso(guideEndsAt(guide)),
        });
        failures = 0;
        dueAt = guideDueAt(guide, clock.now(), random());
        try {
          await writeGuideCache(cacheFile, guide);
        } catch (error) {
          // The guide is in use all the same. Only a restart would miss it.
          log.error("guide_cache_not_written", { error });
        }
      } catch (error) {
        stopped.throwIfAborted();
        // The guide already held stays, and is tried for again later.
        failures += 1;
        log.warn("guide_download_failed", { error, failures });
        dueAt = clock.now() + guideRetryDelayMs(failures);
      }
    }
  };

  return {
    async start() {
      if (stopper) return;
      const { signal } = (stopper = new AbortController());
      let cached: Guide | null = null;
      try {
        cached = await readGuideCache(cacheFile);
      } catch (error) {
        log.warn("guide_cache_unreadable", { error });
      }
      if (signal.aborted) return;
      if (cached) {
        runtime.set({ guide: cached });
        log.info("guide_read_from_cache", {
          downloadedAt: iso(cached.downloadedAt),
        });
      }
      downloads = keepFresh(signal, cached).catch((error: unknown) => {
        if (!signal.aborted) log.error("guide_gave_up", { error });
      });
    },
    async stop() {
      stopper?.abort(new Error("The guide was stopped"));
      stopper = null;
      await downloads;
    },
  };
};
