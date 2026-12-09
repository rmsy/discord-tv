// Keeps every viewer of a channel on the same moment (T5): each page holds
// its picture one target delay behind the home server's clock, so two pages
// that do are in step with each other. docs/architecture.md, "Sync".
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

/** Closer to the target than this, a correction stops. */
const ON_TARGET_MS = 25;

/**
 * Further from the target than this, a correction starts. Between the two
 * the picture is left alone, so that the speed does not flutter.
 */
const DRIFTED_MS = 100;

/** Up to this far off the speed changes a little, and beyond it by more. */
const WELL_OFF_MS = 500;
const SLIGHT_CHANGE = 0.05;
/** The browser keeps the pitch of the sound. */
const MOST_CHANGE = 0.1;

/**
 * A picture already on the smaller change keeps to it until it is this far
 * off. A change of speed costs some browsers a moment: WebKit on Linux seeks
 * for each one, and the picture falls most of a tenth of a second further
 * behind. With one line between the two speeds, a picture that crossed it
 * was put back over it by the change itself, and the two speeds took turns
 * with the picture held half a second behind.
 */
const WORSE_AGAIN_MS = 1000;

/**
 * Further behind than this is far off: speed alone would take half a minute
 * or more, so the picture jumps.
 */
const FAR_OFF_MS = 3000;

/**
 * How much of the stream must be loaded past the target for the picture to
 * be brought forward to it, by speed or by a jump. With less, the picture
 * would arrive with next to nothing left to play and wait again, so it
 * stays where it is until more has loaded.
 */
const KEEP_AHEAD_MS = 2000;

/**
 * Further behind than this, no wait for the stream explains it: the picture
 * was held, as a browser holds one on a page out of sight. hls.js stops
 * loading 30 seconds or more ahead of a held picture, short of the target,
 * so waiting for the stream to reach it could wait for good. The picture
 * jumps at once and the stream loads where it lands.
 */
const LEFT_BEHIND_MS = 20_000;

const STEADY: SyncStep = { playbackRate: 1, jumpMs: null };

/**
 * Decides how to bring the picture back to the target delay. It is pure:
 * everything it knows is in `input`.
 *
 * The engine calls it each time the video reports its position, a few times
 * a second while the picture moves and not at all while it waits for more of
 * the stream. So a picture that waited is behind when it is next asked, and
 * catches up from there.
 *
 * - Behind or ahead by a little: a small change of speed until it is back.
 *   Each line it goes by has another further out for going back, so that a
 *   browser a change of speed costs a moment is not held at the line.
 * - Far behind: one jump forward, once the stream is loaded where it lands.
 * - Ahead, however far: slower, and never a jump back. Only the first viewer
 *   of a channel that has just started is far ahead, and there the stream
 *   has nothing further back to jump to.
 */
export function sync({
  serverNow,
  targetDelayMs,
  playingAt,
  bufferedAheadMs,
  playbackRate,
}: SyncInput): SyncStep {
  const behindMs = serverNow - playingAt - targetDelayMs;
  const offMs = Math.abs(behindMs);

  const correcting = playbackRate !== 1;
  if (offMs <= (correcting ? ON_TARGET_MS : DRIFTED_MS)) return STEADY;

  if (behindMs > 0) {
    const jump: SyncStep = { playbackRate: 1, jumpMs: behindMs };
    if (behindMs >= LEFT_BEHIND_MS) return jump;
    if (bufferedAheadMs - behindMs < KEEP_AHEAD_MS) return STEADY;
    if (behindMs >= FAR_OFF_MS) return jump;
  }

  const onSlightChange =
    Math.abs(Math.abs(playbackRate - 1) - SLIGHT_CHANGE) < SLIGHT_CHANGE / 2;
  const change =
    offMs > (onSlightChange ? WORSE_AGAIN_MS : WELL_OFF_MS)
      ? MOST_CHANGE
      : SLIGHT_CHANGE;
  return {
    playbackRate: behindMs > 0 ? 1 + change : 1 - change,
    jumpMs: null,
  };
}
