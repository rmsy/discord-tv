import { afterEach, expect, test, vi } from "vitest";
import {
  sameSpeed,
  sync,
  timeJump,
  timeSpeedChange,
  UNTIMED,
  UNTIMED_JUMP,
  type JumpCost,
  type SpeedCost,
  type SyncInput,
  type SyncStep,
} from "./sync";

const TARGET = 8000;
const NOW = 1_800_000_000_000;
const STEADY: SyncStep = { playbackRate: 1, jumpMs: null };
const HURRYING: SyncStep = { playbackRate: 1.05, jumpMs: null };

/**
 * A moving picture `behindMs` further back than the target, with plenty
 * loaded, and the stream reaching a second short of the server's clock.
 */
const input = (behindMs: number, rest: Partial<SyncInput> = {}): SyncInput => ({
  serverNow: NOW,
  targetDelayMs: TARGET,
  playingAt: NOW - TARGET - behindMs,
  bufferedAheadMs: 6000 + Math.max(behindMs, 0),
  reachableAheadMs: TARGET - 1000 + behindMs,
  standingStill: false,
  starting: false,
  playbackRate: 1,
  speedCost: UNTIMED,
  jumpCost: UNTIMED_JUMP,
  ...rest,
});

/** A picture `behindMs` back that stands still with nothing loaded where it is. */
const waiting = (behindMs: number, rest: Partial<SyncInput> = {}) =>
  input(behindMs, { bufferedAheadMs: 0, standingStill: true, ...rest });

/** A browser where a change of speed has been timed at this much. */
const costing = (awayMs: number | null, backMs = awayMs): SpeedCost => ({
  awayMs,
  backMs,
  timing: null,
});

/**
 * What the engine asks `ms` after `change`, of a picture that has played at
 * `playbackRate` since and lost `lostMs` on the way.
 */
const later = (
  change: SyncInput,
  speedCost: SpeedCost,
  { ms = 1000, lostMs = 200, playbackRate = 1.05 } = {},
): SyncInput => ({
  ...change,
  serverNow: change.serverNow + ms,
  playingAt: change.playingAt + ms * playbackRate - lostMs,
  playbackRate,
  speedCost,
});

afterEach(() => {
  vi.useRealTimers();
});

test("a picture on target is left alone", () => {
  for (const behindMs of [0, 40, -40, 100, -100]) {
    expect(sync(input(behindMs))).toEqual(STEADY);
  }
});

test("a picture slightly behind plays a little faster until it is back", () => {
  expect(sync(input(300))).toEqual({ playbackRate: 1.05, jumpMs: null });
  // Once it is hurrying it carries on through the last tenth of a second,
  // and stops on the target.
  expect(sync(input(60, { playbackRate: 1.05 }))).toEqual({
    playbackRate: 1.05,
    jumpMs: null,
  });
  expect(sync(input(20, { playbackRate: 1.05 }))).toEqual(STEADY);
});

test("a picture slightly ahead plays a little slower until it is back", () => {
  expect(sync(input(-300))).toEqual({ playbackRate: 0.95, jumpMs: null });
  expect(sync(input(-60, { playbackRate: 0.95 }))).toEqual({
    playbackRate: 0.95,
    jumpMs: null,
  });
  expect(sync(input(-20, { playbackRate: 0.95 }))).toEqual(STEADY);
});

test("further off the speed changes more, and never by more than a tenth", () => {
  for (const behindMs of [600, 1500, 2900]) {
    expect(sync(input(behindMs))).toEqual({ playbackRate: 1.1, jumpMs: null });
    expect(sync(input(-behindMs))).toEqual({ playbackRate: 0.9, jumpMs: null });
  }
});

test("once on the smaller change a picture keeps to it until it is a second off", () => {
  // Coming down from further off, the change drops at half a second.
  expect(sync(input(501, { playbackRate: 1.1 })).playbackRate).toBe(1.1);
  expect(sync(input(499, { playbackRate: 1.1 })).playbackRate).toBe(1.05);
  expect(sync(input(-499, { playbackRate: 0.9 })).playbackRate).toBe(0.95);
  // Put back over that line, by the change of speed itself in a browser it
  // costs a moment, the picture does not go back to the larger one.
  for (const behindMs of [501, 650, 1000]) {
    expect(sync(input(behindMs, { playbackRate: 1.05 })).playbackRate).toBe(
      1.05,
    );
    expect(sync(input(-behindMs, { playbackRate: 0.95 })).playbackRate).toBe(
      0.95,
    );
  }
  expect(sync(input(1001, { playbackRate: 1.05 })).playbackRate).toBe(1.1);
  expect(sync(input(-1001, { playbackRate: 0.95 })).playbackRate).toBe(0.9);
});

test("a picture that overshot a little is left there", () => {
  for (const pastMs of [26, 60, 100]) {
    expect(sync(input(-pastMs, { playbackRate: 1.05 }))).toEqual(STEADY);
    expect(sync(input(pastMs, { playbackRate: 0.95 }))).toEqual(STEADY);
  }
});

test("a picture that overshot turns round", () => {
  expect(sync(input(-200, { playbackRate: 1.05 }))).toEqual({
    playbackRate: 0.95,
    jumpMs: null,
  });
  expect(sync(input(200, { playbackRate: 0.9 }))).toEqual({
    playbackRate: 1.05,
    jumpMs: null,
  });
});

test("a picture far behind jumps to the target in one go", () => {
  expect(sync(input(3000))).toEqual({ playbackRate: 1, jumpMs: 3000 });
  expect(sync(input(12_345, { playbackRate: 1.1 }))).toEqual({
    playbackRate: 1,
    jumpMs: 12_345,
  });
});

test("nothing brings the picture forward until the stream is loaded past the target", () => {
  // Two seconds past the target is enough, for a jump and for hurrying.
  expect(sync(input(5000, { bufferedAheadMs: 7000 })).jumpMs).toBe(5000);
  expect(sync(input(300, { bufferedAheadMs: 2300 })).playbackRate).toBe(1.05);
  // With less the picture stays as it is, even one that was hurrying.
  for (const [behindMs, bufferedAheadMs] of [
    [300, 2299],
    [2000, 3999],
    [5000, 6999],
    [19_999, 21_000],
  ] as const) {
    for (const playbackRate of [1, 1.05, 1.1]) {
      expect(sync(input(behindMs, { bufferedAheadMs, playbackRate }))).toEqual(
        STEADY,
      );
    }
  }
  // Slowing down loads more of the stream, so that still goes ahead.
  expect(sync(input(-300, { bufferedAheadMs: 500 })).playbackRate).toBe(0.95);
});

test("a picture left a long way behind jumps without waiting for the stream", () => {
  // A browser held the picture for a minute, and hls.js stopped loading half
  // a minute ahead of it: the stream will never be loaded as far as the target.
  expect(
    sync(input(60_000, { bufferedAheadMs: 30_000, playbackRate: 1 })),
  ).toEqual({ playbackRate: 1, jumpMs: 60_000 });
  expect(sync(input(20_000, { bufferedAheadMs: 0 })).jumpMs).toBe(20_000);
});

test("a picture standing still with nothing to play where it is jumps to the target at once", () => {
  // As hls.js leaves a picture it moved itself, short of the target: it
  // waits for the stream either way, so speed would be slow for nothing.
  for (const behindMs of [101, 300, 1900, 2999, 12_000]) {
    expect(sync(waiting(behindMs))).toEqual({
      playbackRate: 1,
      jumpMs: behindMs,
    });
  }
  // Whatever it was doing before it stopped. It goes past the target by
  // what a change of speed costs: no jump has been timed yet.
  const timing = { serverNow: NOW, playingAt: NOW - TARGET, playbackRate: 1.1 };
  expect(
    sync(
      waiting(1900, {
        playbackRate: 1.1,
        speedCost: { ...costing(200), timing },
      }),
    ),
  ).toEqual({ playbackRate: 1, jumpMs: 2100 });
  // One already near enough is left where it is.
  expect(sync(waiting(100))).toEqual(STEADY);
  expect(sync(waiting(150, { speedCost: costing(150) }))).toEqual(STEADY);
});

test("a picture with something to play, or moving, does not jump for a little", () => {
  expect(sync(waiting(1900, { bufferedAheadMs: 500 }))).toEqual(STEADY);
  expect(sync(waiting(1900, { standingStill: false }))).toEqual(STEADY);
  // And one ahead is still slowed, never moved back.
  expect(sync(waiting(-1900))).toEqual({ playbackRate: 0.9, jumpMs: null });
});

test("no jump goes further than the stream reaches", () => {
  // The playlist the page had before it was held still: the browser would
  // move the picture only as far as that, and it would be asked again.
  expect(sync(waiting(1900, { reachableAheadMs: 1899 }))).toEqual(STEADY);
  expect(sync(waiting(60_000, { reachableAheadMs: 7000 - 50_000 }))).toEqual(
    STEADY,
  );
  expect(
    sync(input(60_000, { bufferedAheadMs: 30_000, reachableAheadMs: 30_000 })),
  ).toEqual(STEADY);
  expect(sync(waiting(1900, { reachableAheadMs: 1900 })).jumpMs).toBe(1900);
});

test("a picture far ahead slows down and never jumps back", () => {
  for (const behindMs of [-3000, -4000, -7900, -60_000]) {
    expect(sync(input(behindMs))).toEqual({ playbackRate: 0.9, jumpMs: null });
  }
});

test("a page whose own clock is wrong gets the same answer", () => {
  // Both moments it is given are on the home server's clock, so what this
  // browser's clock says makes no difference.
  const asked = [input(300), input(-1500), input(5000), input(0)];
  const answers = asked.map(sync);
  for (const skewMs of [-3_600_000, 90_000, 86_400_000]) {
    vi.useFakeTimers({ now: NOW + skewMs });
    expect(asked.map(sync)).toEqual(answers);
  }
});

// ---------------------------------------------------------------------------
// A browser where a change of speed sets the picture back
// ---------------------------------------------------------------------------

test("a correction ends where going back to normal speed will leave the picture on target", () => {
  const speedCost = costing(250);
  // Hurrying: on the target the stop would leave it a quarter second behind,
  // so it carries on until it is that far past.
  for (const behindMs of [20, 0, -200]) {
    expect(sync(input(behindMs, { playbackRate: 1.05, speedCost }))).toEqual(
      HURRYING,
    );
  }
  expect(sync(input(-230, { playbackRate: 1.05, speedCost }))).toEqual(STEADY);
  // Slowing: the stop itself brings it the last quarter second back.
  expect(sync(input(-300, { playbackRate: 0.95, speedCost }))).toEqual({
    playbackRate: 0.95,
    jumpMs: null,
  });
  expect(sync(input(-270, { playbackRate: 0.95, speedCost }))).toEqual(STEADY);
});

test("it is what going back to normal speed costs that a correction allows for", () => {
  // Free to start and 250 ms to stop, and the other way about.
  const stopCosts = { playbackRate: 1.05, speedCost: costing(0, 250) };
  expect(sync(input(0, stopCosts))).toEqual(HURRYING);
  expect(sync(input(-230, stopCosts))).toEqual(STEADY);
  const startCosts = { playbackRate: 1.05, speedCost: costing(250, 0) };
  expect(sync(input(60, startCosts))).toEqual(HURRYING);
  expect(sync(input(20, startCosts))).toEqual(STEADY);
  // Until a stop has been timed, a start is the best guess at it.
  const startTimed = { playbackRate: 1.05, speedCost: costing(250, null) };
  expect(sync(input(0, startTimed))).toEqual(HURRYING);
  expect(sync(input(-230, startTimed))).toEqual(STEADY);
});

test("no correction starts for less than going back to normal speed costs", () => {
  const speedCost = costing(200);
  for (const behindMs of [150, 200, -150, -200]) {
    expect(sync(input(behindMs, { speedCost }))).toEqual(STEADY);
  }
  expect(sync(input(210, { speedCost }))).toEqual(HURRYING);
  // A cost under a tenth of a second leaves the line where it was.
  expect(sync(input(100, { speedCost: costing(60) }))).toEqual(STEADY);
  expect(sync(input(101, { speedCost: costing(60) }))).toEqual(HURRYING);
  // And however much it costs, more than a fifth of a second off is not
  // left: two viewers off to either side must stay inside T5's half second.
  for (const costsMs of [340, 500]) {
    const speedCost = costing(costsMs);
    expect(sync(input(200, { speedCost }))).toEqual(STEADY);
    expect(sync(input(201, { speedCost }))).toEqual(HURRYING);
    expect(sync(input(-201, { speedCost }))).toEqual(HURRYING);
  }
});

test("the speed is left as it is while the last change is being timed", () => {
  // What the change cost may not all be spent yet, and how much it was is
  // not known: whatever the picture looks like now, the next change waits.
  for (const costsMs of [null, 250]) {
    for (const playbackRate of [1, 1.05, 0.9]) {
      const timing = { serverNow: NOW - 250, playingAt: 0, playbackRate };
      const speedCost = { ...costing(costsMs), timing };
      for (const behindMs of [0, 200, -400, 700, 5000, 30_000]) {
        expect(sync(input(behindMs, { playbackRate, speedCost }))).toEqual({
          playbackRate,
          jumpMs: null,
        });
      }
    }
  }
});

test("a picture ahead by less than its two changes of speed cost is hurried, not slowed", () => {
  const speedCost = costing(250);
  // Slowing would set it back half a second to mend 0.3: it would end up
  // behind. Hurrying sets it back the same and makes up the difference.
  expect(sync(input(-300, { speedCost }))).toEqual(HURRYING);
  expect(sync(input(-600, { speedCost })).playbackRate).toBe(0.9);
  // The two changes are counted each at its own cost.
  expect(sync(input(-300, { speedCost: costing(100, 250) }))).toEqual(HURRYING);
  expect(sync(input(-300, { speedCost: costing(250, 20) })).playbackRate).toBe(
    0.95,
  );
});

test("where a change of speed costs, a picture on the larger change does not ease off", () => {
  // A free browser steps down from a tenth to a twentieth at half a second.
  // The step would be one more stutter here.
  const speedCost = costing(250);
  for (const behindMs of [2000, 400, 100, -100]) {
    expect(sync(input(behindMs, { playbackRate: 1.1, speedCost }))).toEqual({
      playbackRate: 1.1,
      jumpMs: null,
    });
    expect(
      sync(input(-behindMs - 500, { playbackRate: 0.9, speedCost })),
    ).toEqual({ playbackRate: 0.9, jumpMs: null });
  }
  expect(sync(input(-230, { playbackRate: 1.1, speedCost }))).toEqual(STEADY);
  // A picture that falls a long way off on the smaller change still gets
  // the larger one: a minute out of step is worse than a stutter.
  expect(
    sync(input(1500, { playbackRate: 1.05, speedCost })).playbackRate,
  ).toBe(1.1);
  expect(
    sync(input(-1800, { playbackRate: 0.95, speedCost })).playbackRate,
  ).toBe(0.9);
  // It still turns round, and still jumps when far behind, past the target
  // by what a change costs.
  expect(sync(input(400, { playbackRate: 0.9, speedCost })).playbackRate).toBe(
    1.05,
  );
  expect(sync(input(3500, { playbackRate: 1.1, speedCost })).jumpMs).toBe(3750);
  // A speed that is not one of sync's own, picked in the phone's player,
  // is not kept.
  expect(sync(input(400, { playbackRate: 2, speedCost }))).toEqual(HURRYING);
  expect(sync(input(-900, { playbackRate: 0.5, speedCost })).playbackRate).toBe(
    0.9,
  );
  // A reading of next to nothing is a free browser's.
  expect(
    sync(input(400, { playbackRate: 1.1, speedCost: costing(39) })),
  ).toEqual(HURRYING);
  expect(
    sync(input(400, { playbackRate: 1.1, speedCost: costing(40) }))
      .playbackRate,
  ).toBe(1.1);
});

test("a change of speed is timed a second after it is made", () => {
  // 300 ms behind, and hurried: the change sets this picture back 200 ms.
  const change = input(300);
  let speedCost = timeSpeedChange(change, sync(change), false);
  expect(speedCost).toEqual({
    ...UNTIMED,
    timing: {
      serverNow: NOW,
      playingAt: change.playingAt,
      playbackRate: 1.05,
    },
  });

  // Not yet: the picture may still be standing.
  speedCost = timeSpeedChange(
    later(change, speedCost, { ms: 750 }),
    HURRYING,
    false,
  );
  expect(speedCost.awayMs).toBeNull();
  speedCost = timeSpeedChange(later(change, speedCost), HURRYING, false);
  expect(speedCost).toEqual(costing(200, null));
  // And nothing more is read until the next change.
  expect(
    timeSpeedChange(
      later(change, speedCost, { ms: 2000, lostMs: 400 }),
      HURRYING,
      false,
    ),
  ).toBe(speedCost);
});

test("a change back to normal speed is timed apart from one away from it", () => {
  const change = input(0, {
    playbackRate: 1.05,
    speedCost: costing(200, null),
  });
  const timed = timeSpeedChange(change, STEADY, false);
  expect(
    timeSpeedChange(
      later(change, timed, { ms: 1250, lostMs: 60, playbackRate: 1 }),
      STEADY,
      false,
    ),
  ).toEqual(costing(200, 60));
});

test("the cost is the middle of the last one and the newest reading", () => {
  const change = input(0, { playbackRate: 1.05, speedCost: costing(200) });
  const timed = timeSpeedChange(change, STEADY, false);
  expect(
    timeSpeedChange(
      later(change, timed, { ms: 1250, lostMs: 300, playbackRate: 1 }),
      STEADY,
      false,
    ),
  ).toEqual(costing(200, 250));
});

test("a picture that came out ahead of its speed cost nothing", () => {
  const change = input(300);
  const timed = timeSpeedChange(change, sync(change), false);
  expect(
    timeSpeedChange(later(change, timed, { lostMs: -15 }), HURRYING, false),
  ).toEqual(costing(0, null));
});

test("a speed given back as the nearest 32-bit number is still the one sync asked for", () => {
  // Safari gives 0.9 back as 0.8999999761581421 about half a second after
  // it is set (issue 398).
  const SLOWING: SyncStep = { playbackRate: 0.9, jumpMs: null };
  const change = input(-600);
  const timed = timeSpeedChange(change, SLOWING, false);
  const rounded = Math.fround(0.9);
  expect(rounded).not.toBe(0.9);
  const halfWay = later(change, timed, {
    ms: 500,
    lostMs: 270,
    playbackRate: rounded,
  });
  // Sync holds the speed the video reports, and the timing goes on.
  const held = sync(halfWay);
  expect(held.playbackRate).toBe(rounded);
  expect(timeSpeedChange(halfWay, held, false)).toBe(timed);
  // Asked for 0.9 again, against the video's 0.8999999761581421, it is no
  // new change either.
  expect(timeSpeedChange(halfWay, SLOWING, false)).toBe(timed);

  expect(
    timeSpeedChange(
      later(change, timed, { lostMs: 270, playbackRate: rounded }),
      SLOWING,
      false,
    ).awayMs,
  ).toBeCloseTo(270);
});

test("a timing is given up when something else moved or held the picture", () => {
  const givenUp = costing(40);
  const change = input(300, { speedCost: givenUp });
  const timed = timeSpeedChange(change, HURRYING, false);
  expect(timed.timing).not.toBeNull();
  // It waited for the stream, was paused, or was stepped on.
  expect(timeSpeedChange(later(change, timed), HURRYING, true)).toEqual(
    givenUp,
  );
  // Sync itself jumps.
  expect(
    timeSpeedChange(
      later(change, timed),
      { playbackRate: 1, jumpMs: 4000 },
      false,
    ),
  ).toEqual(givenUp);
  // The speed is not the one sync asked for: the engine put it back for a
  // new stream, or the browser did.
  expect(
    timeSpeedChange(later(change, timed, { playbackRate: 1 }), STEADY, false),
  ).toEqual(givenUp);
  // It lost far more than a change of speed costs anywhere.
  expect(
    timeSpeedChange(later(change, timed, { lostMs: 800 }), HURRYING, false),
  ).toEqual(givenUp);
  // A new change is timed from where it is made, not from the last one.
  const again = timeSpeedChange(
    later(change, timed, { ms: 500 }),
    STEADY,
    true,
  );
  expect(again.timing).toMatchObject({ serverNow: NOW + 500, playbackRate: 1 });
});

// ---------------------------------------------------------------------------
// A browser where a jump sets the picture back
// ---------------------------------------------------------------------------

/** A browser where jumps have been timed at this much. */
const jumping = (
  playingMs: number | null,
  startingMs: number | null = null,
): JumpCost => ({ playingMs, startingMs, timing: null });

test("a jump goes past the target by what the last ones cost", () => {
  const jumpCost = jumping(400);
  expect(sync(input(3000, { jumpCost }))).toEqual({
    playbackRate: 1,
    jumpMs: 3400,
  });
  expect(sync(waiting(1900, { jumpCost })).jumpMs).toBe(2300);
  expect(sync(input(60_000, { bufferedAheadMs: 0, jumpCost })).jumpMs).toBe(
    60_400,
  );
  // Whatever a change of speed costs.
  expect(sync(input(3000, { jumpCost, speedCost: costing(270) })).jumpMs).toBe(
    3400,
  );
  expect(sync(input(3000, { jumpCost: jumping(0) })).jumpMs).toBe(3000);
});

test("until a jump has been timed, it goes past the target by what a change of speed costs", () => {
  // Safari holds the picture still at both.
  expect(sync(input(3000, { speedCost: costing(270) })).jumpMs).toBe(3270);
  expect(sync(input(3000, { speedCost: costing(340, 60) })).jumpMs).toBe(3340);
  expect(sync(input(3000, { speedCost: costing(null, 250) })).jumpMs).toBe(
    3250,
  );
  expect(sync(input(3000)).jumpMs).toBe(3000);
});

test("a jump that starts a paused picture as well goes past the target by a start more", () => {
  // Measured in Safari on a Mac: the jump held the picture 0.3 s, and the
  // start after the pause 0.26 s more.
  const starting = true;
  expect(sync(input(3000, { starting, speedCost: costing(270) })).jumpMs).toBe(
    3540,
  );
  // A jump of a playing picture timed, and a start guessed from a change of
  // speed.
  expect(
    sync(
      input(3000, {
        starting,
        speedCost: costing(270),
        jumpCost: jumping(300),
      }),
    ).jumpMs,
  ).toBe(3570);
  // Once one has been timed, that is what it costs.
  const jumpCost = jumping(300, 560);
  expect(sync(input(3000, { starting, jumpCost })).jumpMs).toBe(3560);
  expect(sync(input(3000, { jumpCost })).jumpMs).toBe(3300);
});

test("a jump goes past the target no further than the stream reaches", () => {
  const jumpCost = jumping(400);
  expect(sync(waiting(1900, { jumpCost, reachableAheadMs: 2000 })).jumpMs).toBe(
    2000,
  );
  expect(sync(waiting(1900, { jumpCost, reachableAheadMs: 1899 }))).toEqual(
    STEADY,
  );
});

test("nothing moves the picture while a jump is timed", () => {
  // It landed ahead by what the jump was reckoned to cost, and stands still
  // there, or has only just moved on.
  const jumpCost: JumpCost = {
    ...jumping(600),
    timing: {
      serverNow: NOW,
      landedAt: NOW - TARGET + 600,
      counts: true,
      starting: false,
    },
  };
  for (const behindMs of [-600, -300, 300, 1900, 5000, 30_000]) {
    expect(sync(input(behindMs, { jumpCost }))).toEqual(STEADY);
    expect(sync(waiting(behindMs, { jumpCost }))).toEqual(STEADY);
  }
});

/**
 * A picture 3 s behind, with plenty loaded, that jumps at `NOW`. It lands
 * past the target by `costMs`, what jumps cost so far.
 */
const jumped = (costMs: number | null = 400, rest: Partial<SyncInput> = {}) => {
  const change = input(3000, { jumpCost: jumping(costMs), ...rest });
  const jumpCost = timeJump(change, sync(change), false);
  const landedAt = change.playingAt + 3000 + (costMs ?? 0);
  return { change, jumpCost, landedAt };
};

/**
 * What the engine asks `ms` after the jump of `jumped`, of a picture that
 * stood still `stillMs` where it landed and has played at normal speed since.
 */
const afterJump = (
  { change, jumpCost, landedAt }: ReturnType<typeof jumped>,
  ms: number,
  stillMs: number,
): SyncInput => ({
  ...change,
  serverNow: change.serverNow + ms,
  playingAt: landedAt + Math.max(ms - stillMs, 0),
  standingStill: ms <= stillMs,
  jumpCost,
});

/** What `timeJump` answers of `afterJump`. */
const timedAfter = (
  made: ReturnType<typeof jumped>,
  ms: number,
  stillMs: number,
) => timeJump(afterJump(made, ms, stillMs), STEADY, ms <= stillMs);

test("a jump is timed once the picture moves on from where it landed", () => {
  const made = jumped();
  expect(made.jumpCost).toEqual({
    ...jumping(400),
    timing: {
      serverNow: NOW,
      landedAt: made.landedAt,
      counts: true,
      starting: false,
    },
  });

  // Not while it stands still, however long that is so far.
  for (const ms of [250, 800, 1000]) {
    expect(timedAfter(made, ms, 1000)).toBe(made.jumpCost);
  }
  // Nor before a second has passed, though it has moved.
  expect(timedAfter(made, 750, 500)).toBe(made.jumpCost);
  // Then it is the middle of the last cost and this one.
  expect(timedAfter(made, 1000, 500)).toEqual(jumping(450));
  expect(timedAfter(made, 1250, 1000)).toEqual(jumping(700));
  // The first one timed is taken as it is.
  expect(timedAfter(jumped(null), 1000, 300)).toEqual(jumping(300));
});

test("a jump that started the picture as well is timed apart from one that did not", () => {
  const made = jumped(400, { starting: true });
  expect(made.jumpCost.timing?.starting).toBe(true);
  expect(timedAfter(made, 1000, 560)).toEqual(jumping(400, 560));
});

test("a picture that moved on at once from where it jumped to cost nothing", () => {
  const sooner = afterJump(jumped(null), 1000, 0);
  expect(
    timeJump({ ...sooner, playingAt: sooner.playingAt + 30 }, STEADY, false),
  ).toEqual(jumping(0));
});

test("a jump that set the picture back more than a second is not timed", () => {
  // The stream is slow to load where it landed, which the next jump may not
  // wait for.
  const made = jumped();
  expect(timedAfter(made, 1001, 1001)).toEqual(jumping(400));
  expect(timedAfter(made, 1500, 1001)).toEqual(jumping(400));
  expect(timedAfter(made, 1000, 1000)).toBe(made.jumpCost);
});

test("a new jump is timed from where it is made", () => {
  const made = jumped();
  const again = timeJump(
    afterJump(made, 500, 500),
    { playbackRate: 1, jumpMs: 700 },
    true,
  );
  expect(again.timing).toEqual({
    serverNow: NOW + 500,
    landedAt: made.landedAt + 700,
    counts: true,
    starting: false,
  });
});

test("a jump timing is given up when something else moved the picture on", () => {
  // hls.js over a gap, or the engine's step on from a stuck picture: it is
  // further on than it could have played since the jump.
  const made = jumped();
  const movedOn = afterJump(made, 1000, 0);
  expect(
    timeJump({ ...movedOn, playingAt: movedOn.playingAt + 41 }, STEADY, false),
  ).toEqual(jumping(400));
  expect(
    timeJump({ ...movedOn, playingAt: movedOn.playingAt + 40 }, STEADY, false),
  ).toEqual(jumping(200));
});

test("a jump that lands with little of the stream loaded past it is not timed", () => {
  // It plays out what there is and waits for the rest, as long as the line
  // takes.
  const left = (bufferedAheadMs: number) => {
    const change = input(25_000, { bufferedAheadMs });
    return timeJump(change, sync(change), false).timing?.counts;
  };
  expect(left(25_499)).toBe(false);
  expect(left(25_500)).toBe(true);
  const short = waiting(1500, { bufferedAheadMs: 400 });
  expect(timeJump(short, sync(short), true).timing?.counts).toBe(false);
});

test("a jump that lands where the stream is not loaded yet is not timed", () => {
  // It waits there for as long as the line takes, which says nothing of
  // what the next jump will cost: that one may land where it is loaded.
  const made = jumped(400, { bufferedAheadMs: 0, standingStill: true });
  expect(made.jumpCost.timing?.counts).toBe(false);
  // Sync is held all the same until the picture moves on.
  expect(timedAfter(made, 1000, 1000)).toBe(made.jumpCost);
  expect(timedAfter(made, 1200, 600)).toEqual(jumping(400));
});

test("a far jump goes past the target no further than leaves two seconds loaded", () => {
  const jumpCost = jumping(400);
  expect(sync(input(5000, { bufferedAheadMs: 7400, jumpCost })).jumpMs).toBe(
    5400,
  );
  expect(sync(input(5000, { bufferedAheadMs: 7100, jumpCost })).jumpMs).toBe(
    5100,
  );
  expect(sync(input(5000, { bufferedAheadMs: 7000, jumpCost })).jumpMs).toBe(
    5000,
  );
  // Where nothing can be reached it hurries instead.
  expect(
    sync(input(5000, { bufferedAheadMs: 9000, reachableAheadMs: 0 })),
  ).toEqual({ playbackRate: 1.1, jumpMs: null });
});

// ---------------------------------------------------------------------------
// A picture that plays the way the engine drives it
// ---------------------------------------------------------------------------

/** How often the video reports its position. */
const REPORT_MS = 250;

/** How far the newest loaded part of the stream is behind the server's clock. */
const EDGE_BEHIND_MS = 1000;

/**
 * `costMs` is for a browser where a change of speed is not free: it is asked
 * the speed changed to and how many changes came before, and the picture
 * falls as far further behind as it answers. `seeksToChange` is for one
 * that reports a seek at each change as well, so that none can be timed.
 * `givesBack` is what the browser says the speed is, asked the speed set and
 * how many times the video has reported since. `jumpHoldMs` is how long the
 * picture stands still at each jump before it moves on from where it landed,
 * and `startHoldMs` how much longer when the jump starts it as well.
 */
function viewer(
  startDelayMs: number,
  costMs: (playbackRate: number, changesBefore: number) => number = () => 0,
  seeksToChange = false,
  givesBack: (playbackRate: number, reportsSince: number) => number = (set) =>
    set,
  jumpHoldMs = 0,
  startHoldMs = 0,
) {
  let speedCost = UNTIMED;
  let jumpCost: JumpCost = UNTIMED_JUMP;
  let interrupted = false;
  /** Until when the picture stands still where a jump put it. */
  let heldUntil = -Infinity;
  let now = NOW;
  let playingAt = NOW - startDelayMs;
  let loadedTo = NOW - EDGE_BEHIND_MS;
  let playbackRate = 1;
  let reportsSinceChange = 0;
  /** Every speed sync asked for, and how much was loaded ahead when it did. */
  const asked: { playbackRate: number; bufferedAheadMs: number }[] = [];
  const jumps: number[] = [];
  let changes = 0;

  /** Plays on for this long. Cut off, nothing new arrives from the home server. */
  function play(ms: number, cutOff = false): void {
    for (let passed = 0; passed < ms; passed += REPORT_MS) {
      now += REPORT_MS;
      if (!cutOff) loadedTo = now - EDGE_BEHIND_MS;
      // With nothing left to play, or while a jump holds it, the picture
      // waits, and reports nothing.
      const movingMs = Math.min(REPORT_MS, now - heldUntil);
      if (loadedTo <= playingAt || movingMs <= 0) {
        interrupted = true;
        continue;
      }
      playingAt = Math.min(playingAt + movingMs * playbackRate, loadedTo);

      // All that is listed is loaded.
      ask({ reachableAheadMs: loadedTo - playingAt, standingStill: false });
    }
  }

  /** As the engine does: sync, then the timing of what sync answered. */
  function ask(
    what: Pick<SyncInput, "reachableAheadMs" | "standingStill">,
    starting = false,
  ): void {
    const reported = givesBack(playbackRate, reportsSinceChange);
    reportsSinceChange += 1;
    const report: SyncInput = {
      serverNow: now,
      targetDelayMs: TARGET,
      playingAt,
      bufferedAheadMs: loadedTo - playingAt,
      starting,
      playbackRate: reported,
      speedCost,
      jumpCost,
      ...what,
    };
    const step = sync(report);
    speedCost = timeSpeedChange(report, step, interrupted);
    jumpCost = timeJump(report, step, what.standingStill);
    interrupted = false;
    asked.push({
      playbackRate: step.playbackRate,
      bufferedAheadMs: report.bufferedAheadMs,
    });
    // As the engine does: a speed the video already plays at is not set.
    if (!sameSpeed(step.playbackRate, reported)) {
      playingAt -= costMs(step.playbackRate, changes);
      changes += 1;
      interrupted = seeksToChange;
      playbackRate = step.playbackRate;
      reportsSinceChange = 0;
    }
    if (step.jumpMs !== null) {
      jumps.push(step.jumpMs);
      playingAt += step.jumpMs;
      heldUntil = now + jumpHoldMs + (starting ? startHoldMs : 0);
    }
  }

  /**
   * As Safari pauses a muted picture on a page out of sight, and starts it
   * again once the page is back: the stream loads on meanwhile, and the
   * engine asks sync as the page comes back, before the picture has played.
   */
  function awayFor(ms: number): void {
    now += ms;
    loadedTo = now - EDGE_BEHIND_MS;
    interrupted = true;
    ask({ reachableAheadMs: loadedTo - playingAt, standingStill: false }, true);
  }

  /**
   * As hls.js moves a picture that fell behind its playlist, once it has
   * the playlist afresh: to `delayMs` behind the server's clock, where
   * nothing is loaded yet. The engine asks sync as soon as the picture
   * moves, and as a playlist arrives while it waits.
   */
  function movedTo(delayMs: number): void {
    playingAt = now - delayMs;
    loadedTo = playingAt;
    interrupted = true;
    ask({
      reachableAheadMs: now - EDGE_BEHIND_MS - playingAt,
      standingStill: true,
    });
  }

  return {
    /** How far the picture is from the target delay, either way. */
    offMs: () => Math.abs(now - playingAt - TARGET),
    delayMs: () => now - playingAt,
    asked,
    jumps,
    movedTo,
    awayFor,
    /** How many times the speed changed. */
    changes: () => changes,
    /** What the changes of speed have been timed at. */
    speedCost: () => speedCost,
    /** What the jumps have been timed at. */
    jumpCost: () => jumpCost,
    play,
  };
}

test("two viewers who start apart settle within a tenth of a second of each other", () => {
  // As measured in a browser: the first viewer of a channel that has just
  // started is well ahead of the target, and one who joins is a little behind.
  const first = viewer(TARGET - 4000);
  const joined = viewer(TARGET + 1200);
  // Joining late is made up within twenty seconds.
  joined.play(20_000);
  expect(joined.offMs()).toBeLessThanOrEqual(100);

  first.play(60_000);
  joined.play(40_000);
  expect(first.offMs()).toBeLessThanOrEqual(100);
  expect(joined.offMs()).toBeLessThanOrEqual(100);
  expect(Math.abs(first.delayMs() - joined.delayMs())).toBeLessThanOrEqual(100);

  // Speed alone did it, and once settled the speed is left alone.
  for (const { asked, jumps } of [first, joined]) {
    expect(jumps).toEqual([]);
    expect(asked.at(-1)?.playbackRate).toBe(1);
  }
});

test("a browser that loses a moment at each change of speed still arrives", () => {
  // WebKit on Linux seeks at each change of speed, and in CI the picture fell
  // most of a tenth of a second further behind each time. Joining 1.8 s
  // behind, as a second viewer did there, it comes in a tenth faster, and
  // keeps to that until it is there.
  const joined = viewer(TARGET + 1800, () => 60);
  joined.play(40_000);
  expect(joined.offMs()).toBeLessThanOrEqual(100);
  expect(joined.jumps).toEqual([]);
  expect(joined.changes()).toBe(2);
  expect(joined.asked.at(-1)?.playbackRate).toBe(1);
});

test("one whose changes of speed cannot be timed is not held at the line between the two speeds", () => {
  // The same browser, if the seek it makes for each change is reported: the
  // cost stays unknown. It drops to a twentieth at half a second and is put
  // back over that line by the drop itself.
  const joined = viewer(TARGET + 1800, () => 60, true);
  joined.play(40_000);
  expect(joined.speedCost()).toEqual(UNTIMED);
  expect(joined.jumps).toEqual([]);
  expect(joined.offMs()).toBeLessThanOrEqual(100);
  // Faster, less fast, and normal again: it never went back up.
  expect(joined.changes()).toBe(3);
  expect(joined.asked.at(-1)?.playbackRate).toBe(1);
});

test("a phone that loses a fifth of a second at each change of speed settles, and then plays on untouched", () => {
  // Issue 295, on an iPhone: every change of speed held the picture for
  // about a quarter of a second. Going back to normal speed on the target
  // left it that far behind, so it was hurried again, and the two changes
  // came round every 11 to 14 seconds for as long as the channel played.
  const phone = viewer(TARGET + 300, () => 200);
  phone.play(30_000);
  // Faster and normal again, once.
  expect(phone.changes()).toBe(2);
  expect(phone.asked.at(-1)?.playbackRate).toBe(1);
  expect(phone.offMs()).toBeLessThanOrEqual(100);
  expect(phone.speedCost()).toEqual(costing(200));

  phone.play(120_000);
  expect(phone.changes()).toBe(2);
  expect(phone.offMs()).toBeLessThanOrEqual(100);
  expect(phone.jumps).toEqual([]);
});

test("a Safari that gives the speed back as a 32-bit number makes two changes, not three", () => {
  // Issue 398: taken for another speed, 0.8999999761581421 gave the timing
  // up, and 0.9 set again was timed at nothing, so the first correction
  // eased off to a twentieth on the way: three stutters where two were meant.
  for (const startMs of [1200, -4000]) {
    // Safari says the speed it was set to at first, and the 32-bit number
    // from about a third of a second on.
    const safari = viewer(
      TARGET + startMs,
      () => 270,
      false,
      (set, since) => (since < 2 ? set : Math.fround(set)),
    );
    safari.play(60_000);
    // Away from normal speed and back, and no step between.
    expect(safari.changes()).toBe(2);
    expect(safari.asked.at(-1)?.playbackRate).toBe(1);
    expect(safari.offMs()).toBeLessThanOrEqual(200);
    safari.play(120_000);
    expect(safari.changes()).toBe(2);
    expect(safari.jumps).toEqual([]);
  }
});

test("a phone where one change costs twice the next still settles", () => {
  // The log of issue 295 had the picture lose from 170 to 340 ms a change.
  for (const costs of [
    [170, 340],
    [340, 170],
    [250, 170, 340, 200, 300],
  ]) {
    const phone = viewer(
      TARGET + 300,
      (_playbackRate, changesBefore) =>
        costs[changesBefore % costs.length] ?? 0,
    );
    phone.play(40_000);
    expect(phone.changes()).toBe(2);
    phone.play(120_000);
    expect(phone.changes()).toBe(2);
    // Within what one change costs it, and well within T5's half second.
    expect(phone.offMs()).toBeLessThanOrEqual(200);
  }
});

test("a browser where only one of the two changes costs anything settles at the second go", () => {
  // Nothing measured says a change away from normal speed costs what one
  // back to it does. The first correction can only guess the one from the
  // other, and the second knows both.
  for (const [awayMs, backMs] of [
    [250, 0],
    [0, 250],
    [340, 60],
    [60, 340],
  ] as const) {
    for (const startMs of [300, -300, 1200, -4000]) {
      const lopsided = viewer(TARGET + startMs, (playbackRate) =>
        playbackRate === 1 ? backMs : awayMs,
      );
      lopsided.play(120_000);
      const changes = lopsided.changes();
      expect(changes).toBeLessThanOrEqual(6);
      expect(lopsided.offMs()).toBeLessThanOrEqual(50);

      lopsided.play(240_000);
      expect(lopsided.changes()).toBe(changes);
    }
  }
});

test("the first viewer of a channel on such a phone slows down once and stays", () => {
  const first = viewer(TARGET - 4000, () => 250);
  first.play(60_000);
  expect(first.offMs()).toBeLessThanOrEqual(100);
  const changes = first.changes();
  // Slower and normal: two changes, and no step between them.
  expect(changes).toBe(2);
  first.play(120_000);
  expect(first.changes()).toBe(changes);
  expect(first.jumps).toEqual([]);
});

test("a picture that waited catches up once the stream is back, and not before", () => {
  const stalled = viewer(TARGET);
  stalled.play(5000);
  // Seven seconds are loaded ahead, so the picture runs dry and then waits.
  stalled.play(12_000, true);
  expect(stalled.delayMs()).toBeGreaterThan(TARGET + 4000);
  // It never hurried into the wait.
  expect(stalled.asked.every(({ playbackRate }) => playbackRate === 1)).toBe(
    true,
  );

  stalled.play(2000);
  expect(stalled.jumps).toHaveLength(1);
  expect(stalled.jumps[0]).toBeGreaterThan(4000);
  expect(stalled.offMs()).toBeLessThanOrEqual(100);
});

test("a page held still for a minute is back on target as soon as the stream is", () => {
  // Issue 399: an iPhone held Safari for a minute while another app was in
  // front. The picture played out what it had loaded and stood still.
  const phone = viewer(TARGET, () => 250);
  phone.play(5000);
  phone.play(57_000, true);
  // hls.js put it where it reckoned the live edge was, 1.9 s short of the
  // target: it allows a second for a stall, and its playlist is behind.
  phone.movedTo(TARGET + 1900);
  expect(phone.jumps).toEqual([1900]);
  phone.play(2000);
  expect(phone.offMs()).toBeLessThanOrEqual(100);
  // With no change of speed on the way, and none after.
  phone.play(60_000);
  expect(phone.changes()).toBe(0);
  expect(phone.offMs()).toBeLessThanOrEqual(100);
});

test("a muted Safari page back from a hidden tab is on target within two seconds", () => {
  // Issue 405, as measured in Safari 27.2 on a Mac: Safari pauses a muted
  // picture on a page out of sight. Back on the page 45 s later, a jump to
  // the target stood still 0.3 s while it was made and 0.26 s more for the
  // start, and a change of speed then set it back further: up to 0.76 s
  // late. A change of speed costs it about 270 ms.
  const safari = viewer(TARGET - 4000, () => 270, false, undefined, 300, 260);
  safari.play(60_000);
  expect(safari.offMs()).toBeLessThanOrEqual(200);

  const behindMs = safari.delayMs() - TARGET + 45_000;
  safari.awayFor(45_000);
  // The first jump goes past the target by what a change of speed costs,
  // once for the jump and once for the start.
  expect(safari.jumps).toEqual([behindMs + 540]);
  safari.play(2000);
  expect(safari.offMs()).toBeLessThanOrEqual(100);
  expect(safari.jumpCost()).toEqual(jumping(null, 560));
  safari.play(30_000);
  expect(safari.offMs()).toBeLessThanOrEqual(200);

  // The next goes past it by what that jump cost, and lands on it.
  const changes = safari.changes();
  safari.awayFor(45_000);
  safari.play(2000);
  expect(safari.offMs()).toBeLessThanOrEqual(100);
  safari.play(30_000);
  expect(safari.changes()).toBe(changes);
  expect(safari.offMs()).toBeLessThanOrEqual(100);
});

test("a browser where a jump is free lands on the target", () => {
  const free = viewer(TARGET - 4000);
  free.play(60_000);
  free.awayFor(45_000);
  free.play(2000);
  expect(free.offMs()).toBeLessThanOrEqual(100);
  expect(free.jumpCost()).toEqual(jumping(null, 0));
});

test("a picture waiting for the stream when the playlist comes is moved to the target once", () => {
  // The engine asks sync as each playlist arrives while the picture waits.
  // It goes to the target, waits there for what loads for it, and the next
  // playlist leaves it alone: the engine says it no longer stands still.
  const stalled = viewer(TARGET);
  stalled.play(5000);
  stalled.play(8500, true);
  stalled.movedTo(stalled.delayMs());
  expect(stalled.jumps).toHaveLength(1);
  stalled.play(10_000);
  expect(stalled.jumps).toHaveLength(1);
  expect(stalled.changes()).toBe(0);
  expect(stalled.offMs()).toBeLessThanOrEqual(100);
});

test("a short wait is made up by speed alone", () => {
  const stalled = viewer(TARGET);
  stalled.play(8500, true);
  const behindMs = stalled.delayMs() - TARGET;
  expect(behindMs).toBeGreaterThan(1000);
  expect(behindMs).toBeLessThan(3000);

  stalled.play(30_000);
  expect(stalled.jumps).toEqual([]);
  expect(stalled.offMs()).toBeLessThanOrEqual(100);
});

test("a home server that only just keeps up is not hurried into a wait", () => {
  // Six seconds behind with three loaded, and the stream arriving a segment
  // at a time, no faster than it plays: there is nothing to catch up into.
  const SEGMENT_MS = 2000;
  let now = NOW;
  let playingAt = NOW - TARGET - 6000;
  let loadedTo = playingAt + 3000;
  for (let passed = REPORT_MS; passed <= 40_000; passed += REPORT_MS) {
    now += REPORT_MS;
    if (passed % SEGMENT_MS === 0) loadedTo += SEGMENT_MS;
    playingAt += REPORT_MS;
    expect(
      sync({
        serverNow: now,
        targetDelayMs: TARGET,
        playingAt,
        bufferedAheadMs: loadedTo - playingAt,
        reachableAheadMs: loadedTo - playingAt,
        standingStill: false,
        starting: false,
        playbackRate: 1,
        speedCost: UNTIMED,
        jumpCost: UNTIMED_JUMP,
      }),
    ).toEqual(STEADY);
  }
});
