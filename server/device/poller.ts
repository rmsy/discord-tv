// Notices when someone at home takes or frees a tuner (T4). The device's
// `status.json` is read again and again, the tuners in use that are not the
// server's own are told to the allocator, and the runtime announces what
// that changes. Nothing is started or stopped here.
import { channelNumberSchema } from "@discord-tv/shared";
import {
  setHomeTuners,
  type DeviceTunerStatus,
  type HomeTuner,
  type TunerState,
} from "../core";
import type { Config } from "../config";
import type { Logger, Runtime } from "../runtime";
import { tunerInUse, type Device } from "./index";

/**
 * The wait between one reading of `status.json` and the next. A tuner is
 * idle there within a moment of being freed, so this alone is how long a
 * tuner freed at home goes unseen (docs/findings/device.md). One taken at
 * home is believed at its second reading, so it takes up to twice as long.
 */
export const STATUS_POLL_MS = 2000;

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
  /** Reads at once, then `STATUS_POLL_MS` after each reading is over. */
  start: () => void;
  /**
   * Safe to call when `start` was not. A reading on its way changes
   * nothing when it arrives.
   */
  stop: () => void;
}

export type CreatePoller = (deps: PollerDeps) => Poller;

/**
 * What one reading of `status.json` says is in use at home: every tuner in
 * use that is not the server's own, as "Someone watching in the HDHomeRun
 * app" in docs/findings/device.md tells them apart.
 *
 * - A tuner a slot names is the server's. The device gave that name with
 *   the stream.
 * - A slot with no name yet is a request the device has not answered. Its
 *   tuner is already in use, on that channel, so one unnamed tuner on the
 *   channel is the server's too.
 * - Never one already known to be in use at home, though. The device may
 *   not have given the request a tuner yet, or may have refused it.
 * - Where more than one fits, as when someone at home opens the same
 *   channel in that moment, the server's is the one at its own address.
 *
 * @param status `status.json` as the device sent it.
 * @param tuners The allocator's state: its slots, and the tuners already
 *   known to be in use at home.
 * @param ownAddresses The `TargetIP` of the server's own streams, as far as
 *   it is known.
 */
export function homeTunersOf(
  status: readonly DeviceTunerStatus[],
  tuners: Pick<TunerState, "slots" | "home">,
  ownAddresses: ReadonlySet<string>,
): HomeTuner[] {
  const named = new Set(tuners.slots.map((slot) => slot.resource));
  const knownAtHome = new Set(tuners.home.map((tuner) => tuner.resource));
  let others = status.filter(
    (tuner) => tunerInUse(tuner) && !named.has(tuner.Resource),
  );
  for (const slot of tuners.slots) {
    if (slot.resource !== null) continue;
    const fits = others.filter(
      (tuner) =>
        tuner.VctNumber === slot.channel && !knownAtHome.has(tuner.Resource),
    );
    const own =
      fits.find(
        ({ TargetIP }) => TargetIP !== undefined && ownAddresses.has(TargetIP),
      ) ?? fits[0];
    others = others.filter((tuner) => tuner !== own);
  }
  return others.map(({ Resource, VctNumber }) => ({
    resource: Resource,
    // Tuned by frequency, it has no channel number.
    channel: channelNumberSchema.safeParse(VctNumber).data ?? null,
  }));
}

/**
 * The `TargetIP` of every tuner a slot names: the server's own address, as
 * the device sees it. It can show as IPv4 or as bracketed IPv6.
 */
const ownAddressesIn = (
  status: readonly DeviceTunerStatus[],
  slots: TunerState["slots"],
): string[] => {
  const named = new Set(slots.map((slot) => slot.resource));
  return status.flatMap(({ Resource, TargetIP }) =>
    named.has(Resource) && TargetIP !== undefined ? [TargetIP] : [],
  );
};

export const createPoller: CreatePoller = ({ runtime, log, device }) => {
  /** One for each `start`. Null while stopped. */
  let run: object | null = null;
  let cancelNext: (() => void) | null = null;
  /** So that a device that stays away is logged once, not at every read. */
  let failing = false;
  /** From the last reading that showed a stream of the server's own. */
  let ownAddresses: ReadonlySet<string> = new Set();
  /** The tuners the last reading said were in use at home, by name. */
  let lastSeen: ReadonlySet<string> = new Set();

  const believe = (status: readonly DeviceTunerStatus[]): void => {
    const { tuners } = runtime.state;
    const own = ownAddressesIn(status, tuners.slots);
    if (own.length > 0) ownAddresses = new Set(own);

    // One reading is not enough to say a tuner is in use at home. The
    // device's answer and the server's slots are from two moments, and a
    // tuner the server let go between them, or a moment before the device
    // was asked, is still in the answer. By the next reading it is idle.
    const seen = homeTunersOf(status, tuners, ownAddresses);
    const home = seen.filter((tuner) => lastSeen.has(tuner.resource));
    lastSeen = new Set(seen.map((tuner) => tuner.resource));

    const next = setHomeTuners(tuners, home);
    if (next === tuners) return;
    // The runtime announces it, if it changes what can be watched.
    runtime.set({ tuners: next });
    log.info("home_tuners_changed", { home });
  };

  const poll = async (mine: object): Promise<void> => {
    let failure: { error: unknown } | null = null;
    try {
      const status = await device.status();
      if (run === mine) believe(status);
    } catch (error) {
      failure = { error };
    }
    if (run !== mine) return;

    // What the last reading found stays until the device answers again.
    if (failure && !failing) log.warn("status_poll_failed", failure);
    if (!failure && failing) log.info("status_poll_recovered");
    failing = failure !== null;

    // Only now that this reading is over, however long it took, so that
    // two are never on their way at once.
    cancelNext = runtime.clock.setTimeout(
      () => void poll(mine),
      STATUS_POLL_MS,
    );
  };

  return {
    start() {
      if (run) return;
      run = {};
      // Whatever an earlier run saw is too old to go on.
      failing = false;
      lastSeen = new Set();
      void poll(run);
    },
    stop() {
      run = null;
      cancelNext?.();
      cancelNext = null;
    },
  };
};
