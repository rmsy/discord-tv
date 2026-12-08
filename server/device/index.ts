// The least of the device client, left by ticket 10 so that the server can
// start: it has to ask the device how many tuners there are. Ticket 16 fills
// this folder, all but poller.ts, and keeps these exports. It adds the rest
// of what talks to the HDHomeRun: the lineup, `status.json`, opening a
// channel's stream, looking a channel up by number, and what to do when the
// device is slow or answers badly.
import type { Config } from "../config";
import { deviceDiscoverSchema, type DeviceDiscover } from "../core";
import type { Logger, Runtime } from "../runtime";

export interface DeviceDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
}

export interface Device {
  /**
   * Reads the lineup for the first time, puts the channels friends can watch
   * in `runtime.state.channels`, and keeps them fresh from then on. Rejects
   * when the device cannot be reached, and the server does not start.
   */
  start: () => Promise<void>;
  /** Safe to call when `start` was not, or did not finish. */
  stop: () => Promise<void>;
  /**
   * `GET /discover.json`, asked of the device every time: how many tuners it
   * has, and the `DeviceAuth` a guide download needs, which changes.
   */
  discover: () => Promise<DeviceDiscover>;
}

export type CreateDevice = (deps: DeviceDeps) => Device;

export const createDevice: CreateDevice = ({ config }) => ({
  // Not implemented: until ticket 16 there are no channels to read.
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  discover: async () => {
    const response = await fetch(`${config.deviceUrl}/discover.json`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(
        `The device answered discover.json with ${response.status}`,
      );
    }
    return deviceDiscoverSchema.parse(await response.json());
  },
});
