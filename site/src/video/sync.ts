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
  /**
   * How far past the moment on screen the picture can be moved: to the
   * newest part of the stream the browser has been told of, loaded or not.
   * A browser moves a picture asked to go further only that far.
   */
  reachableAheadMs: number;
  /**
   * True while the picture is not moving and will not until more of the
   * stream loads: it is being moved, or waits for the stream. False where
   * sync itself moved it as it stood still, until it moves again: it waits
   * there for what loads for it.
   */
  standingStill: boolean;
  /**
   * True while the picture is being started, from a pause or for a new
   * stream, and has not played yet: moved now, it starts as well, as when
   * Safari brings back a muted picture it paused on a page out of sight.
   */
  starting: boolean;
  /** The speed the picture plays at now. 1 is normal. */
  playbackRate: number;
  /** What `timeSpeedChange` last answered, or `UNTIMED` before it has. */
  speedCost: SpeedCost;
  /** What `timeJump` last answered, or `UNTIMED_JUMP` before it has. */
  jumpCost: JumpCost;
}

/** What the engine then does to the picture. */
export interface SyncStep {
  /** The speed to play at. 1 is normal. */
  playbackRate: number;
  /** How far to jump: forward when positive, back when negative. Null stays. */
  jumpMs: number | null;
}

/**
 * What is known of what a change of speed costs the picture in this browser.
 * In most it is free. On an iPhone the picture stands still for about a
 * quarter of a second at each one, and falls that much further behind.
 */
export interface SpeedCost {
  /**
   * How far a change away from normal speed, or from one other speed to
   * another, sets the picture back. Null until one has been timed.
   */
  awayMs: number | null;
  /**
   * The same for a change back to normal speed. The two are kept apart
   * because nothing says they cost a browser the same.
   */
  backMs: number | null;
  /** The change being timed: the moment it was made, and the speed since. */
  timing: {
    serverNow: Timestamp;
    playingAt: Timestamp;
    playbackRate: number;
  } | null;
}

export const UNTIMED: SpeedCost = { awayMs: null, backMs: null, timing: null };

/**
 * What is known of what a jump costs the picture in this browser: how far
 * behind where it landed it is by the time it moves on from there. In
 * Safari on a Mac the picture stands still about 0.3 s while it is moved,
 * and a jump that starts a paused picture as well costs about 0.26 s more
 * (issue 405). In Chromium, with the stream loaded there, it is next to
 * nothing.
 */
export interface JumpCost {
  /** A jump of a picture that plays, or null until one has been timed. */
  playingMs: number | null;
  /** A jump that starts the picture as well, or null until one has been timed. */
  startingMs: number | null;
  /**
   * The jump being timed: the moment it was made, where it landed, and
   * whether what the picture loses until it moves on counts as the jump's
   * cost. It does not where the stream was not loaded there, as the picture
   * waits for it as long as the line takes, and not the browser: the next
   * jump may land where it is loaded. Nor where the picture is paused, and
   * waits for whoever starts it. Sync is held all the same.
   */
  timing: {
    serverNow: Timestamp;
    landedAt: Timestamp;
    counts: boolean;
    starting: boolean;
  } | null;
}

export const UNTIMED_JUMP: JumpCost = {
  playingMs: null,
  startingMs: null,
  timing: null,
};

/** Closer to the target than this, a correction stops. */
const ON_TARGET_MS = 25;

/**
 * Further from the target than this, a correction starts. Between the two
 * the picture is left alone, so that the speed does not flutter. Where
 * going back to normal speed costs more than this, the cost is the line: it
 * differs from one change to the next by about as much, so that is how far
 * from the target a correction may leave the picture.
 */
const DRIFTED_MS = 100;

/**
 * However much a change costs, a picture further off than this is brought
 * back: T5 allows two viewers half a second between them, each may be off
 * to its own side, and each reads the server's clock a little differently.
 */
const MOST_LEFT_ALONE_MS = 200;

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
 * with the picture held half a second behind. Once the cost has been timed
 * the picture does not drop to the smaller change at all (`NOT_FREE_MS`), so
 * this is for a browser whose changes could not be timed.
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
 * jumps as soon as the target is in the playlist, and the stream loads where
 * it lands.
 */
const LEFT_BEHIND_MS = 20_000;

/**
 * A picture standing still with less than this loaded where it stands has
 * nothing to play there: it waits for the stream wherever it is.
 */
const NOTHING_TO_PLAY_MS = 500;

/**
 * How long after a change of speed the picture is compared with where that
 * speed should have taken it. What a change cost an iPhone was spent within
 * half a second.
 */
const TIMED_OVER_MS = 1000;

/**
 * A picture that lost more than this lost it to something else, a wait the
 * video did not report for one, so the reading is dropped.
 */
const MOST_COST_MS = 500;

/**
 * A change timed at less than this is taken to be free: a reading is no
 * finer. From here up a change is worth sparing.
 */
const NOT_FREE_MS = 40;

/**
 * A jump that set the picture back further than this is not timed, and
 * nothing more waits for it: something other than the jump held the
 * picture. In Safari a jump and the start after a pause cost about a third
 * of a second.
 */
const MOST_JUMP_COST_MS = 1000;

const STEADY: SyncStep = { playbackRate: 1, jumpMs: null };

/**
 * Whether two speeds are the same one. Safari keeps the speed as a 32-bit
 * number, and some time after it is set to 0.9 gives it back as
 * 0.8999999761581421: still the speed sync asked for (issue 398).
 */
export function sameSpeed(a: number, b: number): boolean {
  return Math.fround(a) === Math.fround(b);
}

/**
 * Decides how to bring the picture back to the target delay. It is pure:
 * everything it knows is in `input`.
 *
 * The engine calls it each time the video reports its position, a few times
 * a second while the picture moves and not at all while it waits for more of
 * the stream. So a picture that waited is behind when it is next asked, and
 * catches up from there. It calls it too whenever the picture is moved, when
 * the page is back in sight, and when the playlist reaches further.
 *
 * - Behind or ahead by a little: a small change of speed until it is back.
 *   Each line it goes by has another further out for going back, so that a
 *   browser a change of speed costs a moment is not held at the line.
 * - Far behind: one jump forward, once the stream is loaded where it lands.
 * - Behind and standing still with nothing to play where it stands: one jump
 *   forward at once, however little behind. It waits for the stream either
 *   way, and a jump costs it nothing more. hls.js moves a picture left
 *   behind its playlist to where it reckons the live edge is, which is
 *   short of the target, and then this takes it the rest of the way before
 *   any of the stream loads there (issue 399).
 * - Ahead, however far: slower, and never a jump back. Only the first viewer
 *   of a channel that has just started is far ahead, and there the stream
 *   has nothing further back to jump to.
 *
 * Where a change of speed sets the picture back (`SpeedCost`), a correction
 * aims for where the picture will be once it is back at normal speed: one
 * that hurries carries on past the target by what stopping costs, and one
 * that slows stops that much short. Without that, each stop left an iPhone a
 * quarter of a second behind, which started the next correction, and the
 * picture stuttered at every change for as long as it played (issue 295).
 * Nothing is decided in the second after a change, while it is timed, and
 * a correction that started on the larger change does not ease off on the
 * way, so that it costs two changes and not three.
 *
 * A jump costs the picture a moment too: in Safari it stands still while it
 * is moved, and while it starts again after a pause, and it may wait for the
 * stream where it lands. So a jump goes past the target by what the last
 * ones of its kind cost (`JumpCost`), and nothing is decided until the
 * picture moves on from there. Without that, a muted Safari page back from
 * a hidden tab landed on the target, stood still 0.56 s for the jump and
 * the start, and a change of speed then set it back further: up to 0.76 s
 * late, and in step only after 5 to 6 s (issue 405).
 */
export function sync({
  serverNow,
  targetDelayMs,
  playingAt,
  bufferedAheadMs,
  reachableAheadMs,
  standingStill,
  starting,
  playbackRate,
  speedCost,
  jumpCost,
}: SyncInput): SyncStep {
  // Nothing moves the picture while a jump is timed. It landed ahead of the
  // target by what the jump was reckoned to cost, and may not have moved on
  // since: left alone, it comes to the target as it starts.
  if (jumpCost.timing) return { playbackRate, jumpMs: null };

  const behindMs = serverNow - playingAt - targetDelayMs;
  const offMs = Math.abs(behindMs);
  // Until one kind of change has been timed, the other is the best guess.
  const backMs = speedCost.backMs ?? speedCost.awayMs ?? 0;
  const awayMs = speedCost.awayMs ?? backMs;
  const leaveAloneMs = Math.min(
    Math.max(DRIFTED_MS, backMs),
    MOST_LEFT_ALONE_MS,
  );

  // A jump lands where the target will be once the picture moves on from
  // there (issue 405). Until a jump has been timed, a browser that holds the
  // picture still at a change of speed is taken to hold it as long at a
  // jump, and as long again at a start: Safari does all three.
  const momentMs = Math.max(awayMs, backMs);
  const playingJumpMs = jumpCost.playingMs ?? momentMs;
  const jumpAheadMs = starting
    ? (jumpCost.startingMs ?? playingJumpMs + momentMs)
    : playingJumpMs;
  // A page held still has the playlist from before until it loads it afresh.
  // Asked to go past the end of it, the browser would stop the picture
  // short, behind and standing still, to be moved again and stopped again.
  const jumpMs = Math.min(behindMs + jumpAheadMs, reachableAheadMs);
  const jumpIfReachable: SyncStep =
    behindMs <= reachableAheadMs ? { playbackRate: 1, jumpMs } : STEADY;
  const waitsAnyway = standingStill && bufferedAheadMs < NOTHING_TO_PLAY_MS;
  // Before the timing below: a jump gives that up in any case.
  if (waitsAnyway && behindMs > leaveAloneMs) return jumpIfReachable;

  // One change at a time. What the last one cost may not all be spent yet,
  // and where it leaves the picture is not known until it has been timed.
  if (speedCost.timing) return { playbackRate, jumpMs: null };

  const correcting = playbackRate !== 1;
  // How far behind the picture comes to rest if it is back at normal speed
  // as soon as can be: one change away while correcting, and two before.
  const restMs = behindMs + backMs + (correcting ? 0 : awayMs);
  if (correcting) {
    // Past the target counts as there: turning round costs a change as well.
    const pastMs = playbackRate > 1 ? -restMs : restMs;
    if (pastMs >= -ON_TARGET_MS && pastMs <= leaveAloneMs) return STEADY;
  } else if (offMs <= leaveAloneMs) return STEADY;

  if (behindMs > 0) {
    if (behindMs >= LEFT_BEHIND_MS) return jumpIfReachable;
    if (bufferedAheadMs - behindMs < KEEP_AHEAD_MS) return STEADY;
    // As much loaded past where the jump lands, which is past the target.
    // No further past the target than leaves as much loaded past where it
    // lands, which the line above makes at least the target.
    if (behindMs >= FAR_OFF_MS && behindMs <= reachableAheadMs) {
      return {
        playbackRate: 1,
        jumpMs: Math.min(jumpMs, bufferedAheadMs - KEEP_AHEAD_MS),
      };
    }
  }

  // A picture ahead by less than its changes of speed will cost is brought
  // to the target by hurrying, of all things.
  const faster = restMs > 0;
  const onChange = (change: number) =>
    Math.abs(Math.abs(playbackRate - 1) - change) < SLIGHT_CHANGE / 2;
  // Where a change costs, each one is a stutter the viewer sees and hears,
  // so a picture on the larger change keeps to it all the way to the target.
  const keepsMostChange =
    onChange(MOST_CHANGE) &&
    faster === playbackRate > 1 &&
    awayMs >= NOT_FREE_MS;
  const change =
    keepsMostChange ||
    offMs > (onChange(SLIGHT_CHANGE) ? WORSE_AGAIN_MS : WELL_OFF_MS)
      ? MOST_CHANGE
      : SLIGHT_CHANGE;
  return { playbackRate: faster ? 1 + change : 1 - change, jumpMs: null };
}

/**
 * Times what a change of speed costs the picture, for the next call of
 * `sync`. The engine calls it after each call of `sync`, with what it asked
 * and was answered, and keeps the answer. It is pure too.
 *
 * A second after a change, the picture is compared with where the new speed
 * should have taken it. `interrupted` says the picture waited, was paused or
 * was moved since the engine last called, or the server's clock was read
 * afresh: what the picture seems to have lost then was not lost to the
 * change, so that timing is given up.
 */
export function timeSpeedChange(
  { serverNow, playingAt, playbackRate, speedCost }: SyncInput,
  step: SyncStep,
  interrupted: boolean,
): SpeedCost {
  const { timing } = speedCost;
  const givenUp: SpeedCost = { ...speedCost, timing: null };
  if (step.jumpMs !== null) return givenUp;
  if (!sameSpeed(step.playbackRate, playbackRate)) {
    return {
      ...speedCost,
      timing: { serverNow, playingAt, playbackRate: step.playbackRate },
    };
  }
  if (!timing) return speedCost;
  // A speed sync did not ask for is the engine's own for a new stream, or
  // the browser's when the stream is attached to the video afresh.
  if (interrupted || !sameSpeed(playbackRate, timing.playbackRate)) {
    return givenUp;
  }

  const elapsedMs = serverNow - timing.serverNow;
  if (elapsedMs < TIMED_OVER_MS) return speedCost;
  const lostMs = elapsedMs * playbackRate - (playingAt - timing.playingAt);
  if (lostMs > MOST_COST_MS) return givenUp;
  // One reading is rough, and the cost differs from one change to the next.
  const cost = Math.max(lostMs, 0);
  const kind = playbackRate === 1 ? "backMs" : "awayMs";
  const last = speedCost[kind];
  return { ...givenUp, [kind]: last === null ? cost : (last + cost) / 2 };
}

/**
 * Times what a jump costs the picture, for the next call of `sync`. The
 * engine calls it after each call of `sync`, with what it asked and was
 * answered, and keeps the answer. It is pure too.
 *
 * Once the picture moves on from where a jump landed, and a second after the
 * jump at the soonest, it is compared with where it would be had it moved
 * on at once. `still` says the picture is not moving now. The engine gives
 * the timing up itself when the picture is paused or the stream let go:
 * what it seems to have lost then was not lost to the jump. A jump holds the
 * picture while it is made, and may leave it waiting for the stream, which
 * does not give the timing up: sync is held until the picture moves on, and
 * the reading counts only where the stream was loaded where it landed.
 */
export function timeJump(
  { serverNow, playingAt, bufferedAheadMs, starting, jumpCost }: SyncInput,
  step: SyncStep,
  still: boolean,
): JumpCost {
  if (step.jumpMs !== null) {
    return {
      ...jumpCost,
      timing: {
        serverNow,
        landedAt: playingAt + step.jumpMs,
        counts: step.jumpMs + NOTHING_TO_PLAY_MS <= bufferedAheadMs,
        starting,
      },
    };
  }
  const { timing } = jumpCost;
  if (!timing) return jumpCost;
  const elapsedMs = serverNow - timing.serverNow;
  // Sync leaves the speed at normal while a jump is timed.
  const lostMs = elapsedMs - (playingAt - timing.landedAt);
  const givenUp: JumpCost = { ...jumpCost, timing: null };
  if (lostMs > MOST_JUMP_COST_MS) return givenUp;
  if (still || elapsedMs < TIMED_OVER_MS) return jumpCost;
  // Moved on further than it could have played: something else moved it.
  if (lostMs < -NOT_FREE_MS || !timing.counts) return givenUp;
  // As rough as a reading of a change of speed, and as varied.
  const cost = Math.max(lostMs, 0);
  const kind = timing.starting ? "startingMs" : "playingMs";
  const last = jumpCost[kind];
  return { ...givenUp, [kind]: last === null ? cost : (last + cost) / 2 };
}
