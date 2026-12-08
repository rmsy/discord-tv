import type { Programme } from "@discord-tv/shared";
import { describe, expect, test } from "vitest";
import {
  downloadDueAt,
  guideEndsAt,
  guideWindow,
  nextDownloadAt,
  nowAndNext,
  retryAfterMs,
} from "./guide";
import type { Guide } from "./state";

const at = (hour: number, minute = 0): number =>
  Date.UTC(2026, 11, 8, hour, minute);

const show = (title: string, from: number, to: number): Programme => ({
  title,
  subtitle: null,
  startsAt: from,
  endsAt: to,
});

// 7.1 has a gap between B and C. 9.1 has one long programme.
const A = show("A", at(5), at(6));
const B = show("B", at(6), at(7));
const C = show("C", at(8), at(9));
const LONG = show("Long", at(4), at(12));
const guide: Guide = {
  downloadedAt: at(5),
  programmes: { "7.1": [A, B, C], "9.1": [LONG] },
};

describe("nowAndNext", () => {
  test.each([
    ["before the guide starts", at(4), null, A],
    ["as a programme starts", at(5), A, B],
    ["during a programme", at(5, 59), A, B],
    ["as one ends and the next starts", at(6), B, C],
    ["between two programmes", at(7, 30), null, C],
    ["during the last programme", at(8, 30), C, null],
    ["once the guide has ended", at(9), null, null],
  ])("%s", (_, now, expectedNow, expectedNext) => {
    expect(nowAndNext(guide, "7.1", now)).toEqual({
      now: expectedNow,
      next: expectedNext,
    });
  });

  test("a channel the guide does not know is without titles", () => {
    expect(nowAndNext(guide, "11.1", at(6))).toEqual({ now: null, next: null });
    expect(nowAndNext(guide, "constructor", at(6))).toEqual({
      now: null,
      next: null,
    });
  });

  test("with no guide yet, every channel is without titles", () => {
    expect(nowAndNext(null, "7.1", at(6))).toEqual({ now: null, next: null });
  });
});

describe("guideWindow", () => {
  test("one row per channel asked for, in that order", () => {
    expect(
      guideWindow(guide, ["9.1", "11.1", "7.1"], at(5, 30), at(8)),
    ).toEqual([
      { number: "9.1", programmes: [LONG] },
      { number: "11.1", programmes: [] },
      // A started before the window and is included whole. C starts as the
      // window ends, so it is not on during it.
      { number: "7.1", programmes: [A, B] },
    ]);
  });

  test("a programme ending as the window starts is not in it", () => {
    expect(guideWindow(guide, ["7.1"], at(6), at(6, 30))).toEqual([
      { number: "7.1", programmes: [B] },
    ]);
  });

  test("a window past the guide's end has no programmes", () => {
    expect(guideWindow(guide, ["7.1", "9.1"], at(12), at(24))).toEqual([
      { number: "7.1", programmes: [] },
      { number: "9.1", programmes: [] },
    ]);
  });

  test("with no guide yet, every row is empty", () => {
    expect(guideWindow(null, ["7.1"], at(0), at(24))).toEqual([
      { number: "7.1", programmes: [] },
    ]);
  });

  test("no channels asked for, no rows", () => {
    expect(guideWindow(guide, [], at(0), at(24))).toEqual([]);
  });
});

describe("guideEndsAt", () => {
  test("is the latest end on any channel", () => {
    expect(guideEndsAt(guide)).toBe(at(12));
  });

  test("is null with no guide, or a guide with no programmes", () => {
    expect(guideEndsAt(null)).toBeNull();
    expect(guideEndsAt({ downloadedAt: at(5), programmes: {} })).toBeNull();
  });
});

describe("the download schedule", () => {
  const HOUR = 60 * 60 * 1000;

  test("the next download is 20 to 28 hours after the last", () => {
    expect(nextDownloadAt(at(5), 0)).toBe(at(5) + 20 * HOUR);
    expect(nextDownloadAt(at(5), 0.5)).toBe(at(5) + 24 * HOUR);
    expect(nextDownloadAt(at(5), 0.999_999_9)).toBeLessThanOrEqual(
      at(5) + 28 * HOUR,
    );
  });

  test("the wait after a failure doubles, up to four hours", () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(retryAfterMs)).toEqual(
      [10, 20, 40, 80, 160, 240, 240].map((minutes) => minutes * 60_000),
    );
  });

  test.each([
    ["no cache", null, at(5)],
    ["a cache that is due", at(4), at(5)],
    ["a cache that is not due yet", at(9), at(9)],
    [
      "a cache from a clock that went back",
      at(5) + 99 * HOUR,
      at(5) + 28 * HOUR,
    ],
  ])("at the start, with %s", (_, cachedDueAt, expected) => {
    expect(downloadDueAt(cachedDueAt, at(5))).toBe(expected);
  });
});
