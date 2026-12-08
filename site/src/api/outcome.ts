import type { ErrorResponse } from "@discord-tv/shared";

/** An error the home server answered with, other than refusing the passcode. */
export type Refusal = Exclude<ErrorResponse, { error: "unauthorized" }>;

/** Why a request gave no value. */
export type Failure =
  /** The home server refused the passcode, or the request carried none (A3). */
  | { kind: "private" }
  /**
   * The home server could not be reached (A4): no answer, no answer in time,
   * or an answer that is not the contract's.
   */
  | { kind: "offline" }
  /** The home server answered with one of the contract's other errors. */
  | { kind: "refused"; error: Refusal }
  /** The caller's own signal stopped the request. */
  | { kind: "aborted" };

/** What every request answers. It never throws. */
export type Outcome<T> =
  { ok: true; value: T } | { ok: false; failure: Failure };
