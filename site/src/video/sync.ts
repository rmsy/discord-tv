import type { Timestamp } from "@discord-tv/shared";

/** What the engine measures, about twice a second while a picture plays. */
export interface SyncInput {
  /** The server's clock now, from the last watch or heartbeat answer. */
  serverNow: Timestamp;
  /**
   * The moment on screen, on the server's clock, from the timestamps in the
   * playlist. `serverNow - playingAt` is how far behind live the viewer is.
   */
  playingAt: Timestamp;
  /** How far behind `serverNow` every viewer should play (T5). */
  targetDelayMs: number;
  /** The speed playback runs at now. 1 is normal. */
  playbackRate: number;
  /** How much picture is loaded ahead of the moment on screen. */
  bufferedAheadMs: number;
}

/** What the engine then does to the picture. */
export interface SyncCorrection {
  /** The speed to play at. 1 is normal. */
  playbackRate: number;
  /** How far to jump, forward when positive. Null to stay. */
  jumpMs: number | null;
}

const HOLD: SyncCorrection = { playbackRate: 1, jumpMs: null };

/**
 * Keeps viewers of one channel on the same moment (T5). The engine calls it
 * with the server's clock and applies whatever it answers.
 *
 * A stub: it never corrects. Ticket 35 replaces the body with the gentle
 * correction, as a pure function of its input. Until then a picture starts
 * at the target delay, which is the engine's doing, and nothing brings it
 * back after a stall.
 */
export const sync: (input: SyncInput) => SyncCorrection = () => HOLD;
