// Silicondust's free guide (C2, D27): read from the cache at the start, then
// downloaded once every 20 to 28 hours and put in `runtime.state.guide`.
// What is on is worked out from it by `core/guide.ts`. After each download
// the channel logos it names are fetched, or checked again, and kept beside
// it (D33, `./logos`).
import { join } from "node:path";
import type { ChannelLogo, ChannelNumber, Timestamp } from "@discord-tv/shared";
import type { Config } from "../config";
import {
  downloadDueAt,
  guideEndsAt,
  nextDownloadAt,
  retryAfterMs,
} from "../core";
import type { Device } from "../device";
import type { Logger, Runtime } from "../runtime";
import { readCache, writeCache } from "./cache";
import {
  channelLogos,
  downloadLogo,
  logosBase,
  logosFolder,
  logosToFetch,
  namedLogos,
  readKeptLogos,
  removeUnusedCopies,
  writeKeptLogos,
} from "./logos";
import { readLimited } from "./io";
import { parseXmltv, type ParsedGuide } from "./xmltv";

export { logoFile, logosFolder } from "./logos";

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
 *
 * Its `logos` name the copies kept in `<guideCacheDir>/logos/`. At a start,
 * every logo the guide names that has no copy is fetched, one at a time.
 * After each download every one it names is, to check the copies: a changed
 * picture gets a new id. That never holds up the guide: each new or
 * changed copy is put in `logos` as it arrives. One that fails is tried
 * again after the next download, and a copy that fails its check is kept.
 * Once every logo has been tried, the copies the guide no longer names, and
 * the old pictures of those that changed, are deleted.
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

export const createGuide: CreateGuide = ({ config, runtime, log, device }) => {
  const { clock } = runtime;
  const file = join(config.guideCacheDir, CACHE_FILE);
  const folder = logosFolder(config.guideCacheDir);
  const base = logosBase(config.guideUrl);
  /** One for each `start`, aborted by `stop`. Null while stopped. */
  let run: AbortController | null = null;
  let cancelNext: (() => void) | null = null;
  let downloading: Promise<void> | null = null;
  /** Failed downloads in a row, for the wait before the next try. */
  let failures = 0;
  /** The logo addresses of the guide in use. Null before there is one. */
  let icons: Record<ChannelNumber, string> | null = null;
  /** Every logo with a copy, by address. */
  let kept = new Map<string, ChannelLogo>();
  let fetchingLogos: Promise<void> | null = null;
  /**
   * A round asked for while one runs, which goes next: checking the copies
   * if any who asked wanted that.
   */
  let queued: { check: boolean } | null = null;

  /**
   * Puts a guide in the state, with the logos that have a copy: by default
   * the one there, as a logo arrives. One taken out of the state stays out.
   */
  const publish = (guide = runtime.state.guide): void => {
    if (guide) {
      runtime.set({
        guide: { ...guide, logos: channelLogos(icons ?? {}, kept) },
      });
    }
  };

  /** Writes `logos.json`, and says whether it could. */
  const saveList = async (): Promise<boolean> => {
    try {
      await writeKeptLogos(folder, kept);
      return true;
    } catch (error) {
      // The copies are in use. A restart fetches those not listed again.
      log.warn("logo_list_write_failed", { error });
      return false;
    }
  };

  /**
   * One round: fetches, one at a time, each logo of the guide in use that
   * has no copy, and with `check` each that has one too. Then deletes the
   * copies no longer used. Called again while it runs, it goes round once
   * more when it is done: even after its last fetch, until it has let go of
   * `fetchingLogos`.
   */
  const fetchLogos = (mine: AbortController, check: boolean): void => {
    if (fetchingLogos) {
      queued = { check: check || (queued?.check ?? false) };
      return;
    }
    fetchingLogos = (async () => {
      if (!icons) return;
      for (const address of logosToFetch(icons, kept, base, check)) {
        if (mine.signal.aborted) return;
        const old = kept.get(address);
        let logo: ChannelLogo;
        try {
          logo = await downloadLogo({
            address,
            base,
            folder,
            signal: mine.signal,
          });
        } catch (error) {
          if (mine.signal.aborted) return;
          // A copy is kept. A channel without one has no logo until the
          // next download tries again.
          log.warn("logo_download_failed", { address, error });
          continue;
        }
        if (old?.id === logo.id) continue;
        kept.set(address, logo);
        publish();
        await saveList();
      }
      if (mine.signal.aborted) return;
      kept = namedLogos(icons, kept);
      // A copy is deleted only once the list no longer names it.
      if (!(await saveList())) return;
      try {
        await removeUnusedCopies(folder, kept);
      } catch (error) {
        // They are deleted after a later round.
        log.warn("logo_copies_remove_failed", { error });
      }
    })()
      .catch((error: unknown) => {
        log.warn("logo_fetch_failed", { error });
      })
      .finally(() => {
        fetchingLogos = null;
        const next = queued;
        queued = null;
        if (next && !mine.signal.aborted) fetchLogos(mine, next.check);
      });
  };

  /**
   * Settles once no download or logo fetch is on its way, including a logo
   * fetch that a download starts, or that starts again, while it waits.
   */
  const idle = async (): Promise<void> => {
    while (downloading || fetchingLogos) {
      await Promise.all([downloading, fetchingLogos]);
    }
  };

  const scheduleAt = (at: Timestamp): void => {
    cancelNext?.();
    cancelNext = clock.setTimeout(() => {
      cancelNext = null;
      download();
      return idle();
    }, at - clock.now());
  };

  /**
   * One download, with a `DeviceAuth` read from the device just before.
   * Nothing in here logs the address it is sent to, which carries it.
   */
  const fetchGuide = async (signal: AbortSignal): Promise<ParsedGuide> => {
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
    const xml = await readLimited(response, MAX_GUIDE_BYTES, "the guide");
    const guide = parseXmltv(xml.toString("utf8"), downloadedAt);
    // An empty reply must not replace a guide that has programmes.
    if (guideEndsAt(guide) === null) throw new Error("the guide is empty");
    return guide;
  };

  const download = (): void => {
    const mine = run;
    if (!mine || downloading) return;
    downloading = (async () => {
      try {
        const { icons: named, ...guide } = await fetchGuide(mine.signal);
        if (mine.signal.aborted) return;
        failures = 0;
        const dueAt = nextDownloadAt(guide.downloadedAt, Math.random());
        icons = named;
        publish(guide);
        log.info("guide_downloaded", {
          channels: Object.keys(guide.programmes).length,
          nextDownloadAt: new Date(dueAt).toISOString(),
        });
        scheduleAt(dueAt);
        fetchLogos(mine, true);
        try {
          await writeCache(file, { guide, icons, nextDownloadAt: dueAt });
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
      await Promise.all([downloading, fetchingLogos]);
      const [cached, logos] = await Promise.all([
        readCache(file).catch((error: unknown) => {
          log.warn("guide_cache_unreadable", { error });
          return null;
        }),
        readKeptLogos(folder).catch((error: unknown) => {
          log.warn("logo_list_unreadable", { error });
          return null;
        }),
      ]);
      if (run !== mine) return;
      kept = new Map(logos);
      if (cached) {
        icons = cached.icons;
        publish(cached.guide);
      }
      const now = clock.now();
      const dueAt = downloadDueAt(cached?.nextDownloadAt ?? null, now);
      // The cached guide's logos without a copy, even if its download fails.
      fetchLogos(mine, false);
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
      await Promise.all([downloading, fetchingLogos]);
    },
  };
};
