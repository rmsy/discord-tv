// Stub left by ticket 27. Ticket 35 replaces the body of `sync` and may add
// to `SyncInput`'s uses, but keeps both shapes: the engine already calls it.
import type { Timestamp } from "@discord-tv/shared";

/** What the engine knows each time the picture moves on. */
export interface SyncInput {
  /** The home server's clock now, worked out from its last answer. */
  serverNow: Timestamp;
  /** How far behind the server's clock every viewer plays (T5). */
  targetDelayMs: number;
  /** The moment on screen, on the clock the playlist is stamped with. */
  playingAt: Timestamp;
  /** How much of the stream is loaded past the moment on screen. */
  bufferedAheadMs: number;
  /** The speed the picture plays at now. 1 is normal. */
  playbackRate: number;
}

/** What the engine then does to the picture. */
export interface SyncStep {
  /** The speed to play at. 1 is normal. */
  playbackRate: number;
  /** How far to jump: forward when positive, back when negative. Null stays. */
  jumpMs: number | null;
}

/**
 * Decides how to bring the picture back to the target delay. It is pure:
 * everything it knows is in `input`.
 *
 * The engine calls it each time the video reports its position, a few times
 * a second while the picture moves and not at all while it waits for more of
 * the stream. Until ticket 35 it changes nothing, and the picture stays
 * where the engine started it: the target delay behind the newest part of
 * the stream.
 */
export function sync(input: SyncInput): SyncStep {
  void input;
  return { playbackRate: 1, jumpMs: null };
}
