// Stub left by ticket 10. Ticket 31 fills this file and keeps these exports.
import type { Config } from "../config";
import type { Logger, Runtime } from "../runtime";
import type { Device } from "./index";

export interface PollerDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  device: Device;
}

/**
 * Reads the device's `status.json` on an interval and tells the allocator
 * which tuners are in use at home (T4), with `setHomeTuners` and
 * `runtime.set({ tuners })`. The runtime announces what that changes.
 */
export interface Poller {
  start: () => void;
  /** Safe to call when `start` was not. */
  stop: () => void;
}

export type CreatePoller = (deps: PollerDeps) => Poller;

export const createPoller: CreatePoller = () => ({
  // Not implemented: ticket 31 fills server/device/poller.ts. Until then
  // there is nothing to start or stop, and a tuner taken at home goes unseen.
  start: () => {},
  stop: () => {},
});
