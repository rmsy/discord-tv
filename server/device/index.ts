// Everything the rest of the server asks of the HDHomeRun, and the one list
// of channels friends can watch. `client.ts` is the only code that talks to
// the device and `registry.ts` keeps the list. `poller.ts` is ticket 31's.
import type { ChannelNumber } from "@discord-tv/shared";
import type { Config } from "../config";
import type { DeviceDiscover, DeviceTunerStatus, LineupChannel } from "../core";
import type { Logger, Runtime } from "../runtime";
import {
  createDeviceClient,
  TuneError,
  type DeviceStream,
  type DeviceTimeouts,
} from "./client";
import { createRegistry } from "./registry";

export {
  DEVICE_TIMEOUTS,
  DeviceError,
  TuneError,
  tunerInUse,
  type DeviceStream,
  type DeviceTimeouts,
} from "./client";
export { LINEUP_REFRESH_MS } from "./registry";

export interface DeviceDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  /** Shorter waits, for a test of a device that does not answer. */
  timeouts?: Partial<DeviceTimeouts>;
}

/**
 * Once `stop` has been called, every call that asks the device rejects with
 * an `AbortError` instead of what its own lines say: nobody is asking any
 * more, and nothing is wrong with the device.
 */
export interface Device {
  /**
   * Reads the lineup for the first time, puts the channels friends can watch
   * in `runtime.state.channels`, and keeps them fresh from then on. Rejects
   * when the device cannot be reached, and the server does not start.
   */
  start: () => Promise<void>;
  /**
   * Safe to call when `start` was not, or did not finish. It ends every
   * request on its way and closes every stream still open, and from then on
   * the device is not asked again.
   */
  stop: () => Promise<void>;
  /**
   * `GET /discover.json`, asked of the device every time: how many tuners it
   * has, and the `DeviceAuth` a guide download needs, which changes. Rejects
   * with a `DeviceError`, which says whether the device was unreachable.
   */
  discover: () => Promise<DeviceDiscover>;
  /**
   * `GET /status.json`, asked every time: each tuner, in use or not
   * (`tunerInUse`). Rejects with a `DeviceError`.
   */
  status: () => Promise<DeviceTunerStatus[]>;
  /**
   * Every channel friends can watch, in the order they are listed. The same
   * list as `runtime.state.channels`.
   */
  channels: () => readonly LineupChannel[];
  /**
   * The channel with that number, or null: for a number the device does not
   * have, and for a channel that is hidden (D7).
   */
  channel: (number: ChannelNumber) => LineupChannel | null;
  /**
   * Asks the device for a channel's stream, which takes a tuner, and
   * resolves once its reply has begun: the reply itself, with the tuner's
   * name. Reading the stream fails once it is closed (`DeviceStream.body`).
   *
   * Look the channel up with `channel` first, and answer "unknown_channel"
   * for one it does not know. Such a channel is refused here too, without
   * asking the device, but as "tune_failed": by then it can only be one
   * that left the lineup a moment ago.
   *
   * @param options.signal Gives up when aborted, before the reply or after.
   * @throws {TuneError} whose `code` is the contract's: "all_tuners_busy",
   *   "no_signal", or "tune_failed" for any other reply, a dropped
   *   connection, or no reply within `DEVICE_TIMEOUTS.streamMs`. When
   *   `options.signal` is what ended it, the signal's reason is thrown
   *   instead.
   */
  openStream: (
    channel: ChannelNumber,
    options?: { signal?: AbortSignal },
  ) => Promise<DeviceStream>;
}

export type CreateDevice = (deps: DeviceDeps) => Device;

export const createDevice: CreateDevice = ({
  config,
  runtime,
  log,
  timeouts,
}) => {
  const stopped = new AbortController();
  const client = createDeviceClient({
    deviceUrl: config.deviceUrl,
    deviceStreamUrl: config.deviceStreamUrl,
    timeouts,
    signal: stopped.signal,
  });
  const registry = createRegistry({
    readLineup: client.lineup,
    isScanning: async () =>
      Boolean((await client.lineupStatus()).ScanInProgress),
    runtime,
    log,
    signal: stopped.signal,
  });

  return {
    start: registry.start,
    stop: () => {
      stopped.abort();
      return Promise.resolve();
    },
    discover: client.discover,
    status: client.status,
    channels: registry.channels,
    channel: registry.channel,
    openStream: async (channel, options) => {
      if (!registry.channel(channel)) {
        throw new TuneError(
          "tune_failed",
          `${JSON.stringify(channel)} is not a channel friends can watch`,
        );
      }
      return client.openStream(channel, options);
    },
  };
};
