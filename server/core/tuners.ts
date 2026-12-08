// Stub left by ticket 6. Ticket 12 fills this file and keeps these exports.
import type { TunersCore } from "./state";

const notImplemented = (): never => {
  throw new Error("not implemented: ticket 12 fills server/core/tuners.ts");
};

export const createTunerState: TunersCore["createTunerState"] = notImplemented;
export const requestTuner: TunersCore["requestTuner"] = notImplemented;
export const tunerOpened: TunersCore["tunerOpened"] = notImplemented;
export const releaseTuner: TunersCore["releaseTuner"] = notImplemented;
export const setHomeTuners: TunersCore["setHomeTuners"] = notImplemented;
export const tunerAvailability: TunersCore["tunerAvailability"] =
  notImplemented;
