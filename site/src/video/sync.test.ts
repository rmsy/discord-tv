import { afterEach, expect, test, vi } from "vitest";
import { sync, type SyncInput, type SyncStep } from "./sync";

const TARGET = 8000;
const NOW = 1_800_000_000_000;
const STEADY: SyncStep = { playbackRate: 1, jumpMs: null };

/** A picture `behindMs` further back than the target, with plenty loaded. */
const input = (behindMs: number, rest: Partial<SyncInput> = {}): SyncInput => ({
  serverNow: NOW,
  targetDelayMs: TARGET,
  playingAt: NOW - TARGET - behindMs,
  bufferedAheadMs: 6000 + Math.max(behindMs, 0),
  playbackRate: 1,
  ...rest,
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
// A picture that plays the way the engine drives it
// ---------------------------------------------------------------------------

/** How often the video reports its position. */
const REPORT_MS = 250;

/** How far the newest loaded part of the stream is behind the server's clock. */
const EDGE_BEHIND_MS = 1000;

/**
 * `changeCostsMs` is for a browser where a change of speed is not free: the
 * picture falls that much further behind at each one.
 */
function viewer(startDelayMs: number, changeCostsMs = 0) {
  let now = NOW;
  let playingAt = NOW - startDelayMs;
  let loadedTo = NOW - EDGE_BEHIND_MS;
  let playbackRate = 1;
  /** Every speed sync asked for, and how much was loaded ahead when it did. */
  const asked: { playbackRate: number; bufferedAheadMs: number }[] = [];
  const jumps: number[] = [];
  let changes = 0;

  /** Plays on for this long. Cut off, nothing new arrives from the home server. */
  function play(ms: number, cutOff = false): void {
    for (let passed = 0; passed < ms; passed += REPORT_MS) {
      now += REPORT_MS;
      if (!cutOff) loadedTo = now - EDGE_BEHIND_MS;
      // With nothing left to play the picture waits, and reports nothing.
      if (loadedTo <= playingAt) continue;
      playingAt = Math.min(playingAt + REPORT_MS * playbackRate, loadedTo);

      const bufferedAheadMs = loadedTo - playingAt;
      const step = sync({
        serverNow: now,
        targetDelayMs: TARGET,
        playingAt,
        bufferedAheadMs,
        playbackRate,
      });
      asked.push({ playbackRate: step.playbackRate, bufferedAheadMs });
      if (step.playbackRate !== playbackRate) {
        changes += 1;
        playingAt -= changeCostsMs;
      }
      playbackRate = step.playbackRate;
      if (step.jumpMs !== null) {
        jumps.push(step.jumpMs);
        playingAt += step.jumpMs;
      }
    }
  }

  return {
    /** How far the picture is from the target delay, either way. */
    offMs: () => Math.abs(now - playingAt - TARGET),
    delayMs: () => now - playingAt,
    asked,
    jumps,
    /** How many times the speed changed. */
    changes: () => changes,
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
  // behind, as a second viewer did there, it comes in a tenth faster, drops
  // to a twentieth at half a second, and is put back over that line.
  const joined = viewer(TARGET + 1800, 60);
  joined.play(40_000);
  expect(joined.offMs()).toBeLessThanOrEqual(100);
  expect(joined.jumps).toEqual([]);
  // Faster, less fast, and normal again: it never went back up.
  expect(joined.changes()).toBe(3);
  expect(joined.asked.at(-1)?.playbackRate).toBe(1);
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
        playbackRate: 1,
      }),
    ).toEqual(STEADY);
  }
});
