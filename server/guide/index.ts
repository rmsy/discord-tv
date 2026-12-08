// Stub left by ticket 10. Ticket 15 fills this folder and keeps these exports.
import type { Config } from "../config";
import type { Device } from "../device";
import type { Logger, Runtime } from "../runtime";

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

export const createGuide: CreateGuide = () => ({
  // Not implemented: ticket 15 fills server/guide/. Until then there is
  // nothing to start or stop, and every channel is without titles.
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
});
