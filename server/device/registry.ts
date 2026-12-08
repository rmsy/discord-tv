// The one list of channels friends can watch, which every route shares. It
// is the device's lineup through `filterLineup`, kept in
// `runtime.state.channels` and read again from the device now and then.
// No channel is ever written down here: they all come from the device.
import type { ChannelNumber } from "@discord-tv/shared";
import {
  filterLineup,
  type DeviceLineupEntry,
  type LineupChannel,
} from "../core";
import type { Logger, Runtime } from "../runtime";

/**
 * How often the lineup is read again. It changes only when the channels are
 * scanned again at home, so this is how long a new channel takes to show.
 */
export const LINEUP_REFRESH_MS = 10 * 60 * 1000;

const numbersOf = (channels: readonly LineupChannel[]): Set<ChannelNumber> =>
  new Set(channels.map((channel) => channel.number));

/**
 * @param options.readLineup `GET /lineup.json`, as the device client reads
 *   it.
 * @param options.isScanning Whether the device is scanning for channels
 *   now, from its `lineup_status.json`.
 * @param options.signal Aborted as the server stops: the lineup is not read
 *   again, and a read on its way changes nothing.
 */
export function createRegistry(options: {
  readLineup: () => Promise<DeviceLineupEntry[]>;
  isScanning: () => Promise<boolean>;
  runtime: Runtime;
  log: Logger;
  signal: AbortSignal;
}) {
  const { readLineup, isScanning, runtime, log, signal } = options;
  let cancelRefresh: (() => void) | null = null;
  signal.addEventListener("abort", () => cancelRefresh?.(), { once: true });

  const read = async () => {
    const lineup = await readLineup();
    signal.throwIfAborted();
    const channels = filterLineup(lineup);
    return { channels, hidden: lineup.length - channels.length };
  };

  const refresh = async (): Promise<void> => {
    // What the lineup holds half way through a scan is not known, and need
    // not be: the list it had stays until the scan is over.
    if (await isScanning()) {
      if (!signal.aborted) log.info("lineup_scan_in_progress");
      return;
    }
    const { channels, hidden } = await read();
    const before = runtime.state.channels;
    if (JSON.stringify(before) === JSON.stringify(channels)) return;
    if (channels.length === 0) {
      // A device that had channels and now lists none is busy with
      // something. The list it had is the better guess.
      log.warn("lineup_empty", { hidden });
      return;
    }
    runtime.set({ channels });
    const had = numbersOf(before);
    const has = numbersOf(channels);
    log.info("lineup_changed", {
      channels: channels.length,
      hidden,
      added: [...has].filter((number) => !had.has(number)),
      removed: [...had].filter((number) => !has.has(number)),
    });
  };

  const refreshLater = (): void => {
    cancelRefresh = runtime.clock.setTimeout(() => {
      void refresh()
        // The list it had stays, and the next read may do better.
        .catch((error: unknown) => {
          if (!signal.aborted) log.warn("lineup_refresh_failed", { error });
        })
        .then(() => {
          if (!signal.aborted) refreshLater();
        });
    }, LINEUP_REFRESH_MS);
  };

  return {
    /**
     * Reads the lineup for the first time and keeps it fresh from then on.
     * Rejects, with nothing left running, when the device cannot be read.
     * Call it once.
     */
    start: async (): Promise<void> => {
      const { channels, hidden } = await read();
      runtime.set({ channels });
      log.info("lineup_read", { channels: channels.length, hidden });
      refreshLater();
    },
    channels: (): readonly LineupChannel[] => runtime.state.channels,
    /** A hidden channel is not in the list (D7), so it is not found. */
    channel: (number: ChannelNumber): LineupChannel | null =>
      runtime.state.channels.find((channel) => channel.number === number) ??
      null,
  };
}
