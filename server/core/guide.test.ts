import {
  guideChannelSchema,
  nowNextSchema,
  type Programme,
  type Timestamp,
} from "@discord-tv/shared";
import { HOUR, MINUTE } from "@discord-tv/shared/fixtures";
import { describe, expect, test } from "vitest";
import {
  buildGuide,
  guideDueAt,
  guideEndsAt,
  guideRetryDelayMs,
  guideSchema,
  guideWindow,
  nowAndNext,
  type XmltvProgramme,
} from "./guide";
import type { Guide } from "./state";

const DAY = 24 * HOUR;

/** Midnight in Chicago on Tuesday, December 8, 2026. */
const MIDNIGHT: Timestamp = Date.UTC(2026, 11, 8, 6);

/** A programme by the minutes after `MIDNIGHT` it starts and ends at. */
const show = (title: string, from: number, to: number): Programme => ({
  title,
  subtitle: null,
  startsAt: MIDNIGHT + from * MINUTE,
  endsAt: MIDNIGHT + to * MINUTE,
});

const on = (channelId: string, programme: Programme): XmltvProgramme => ({
  ...programme,
  channelId,
});

const news = show("News", 0, 30);
const weather = show("Weather", 30, 60);
const film = show("Film", 60, 180);
/** Starts an hour after the film ends, and runs into the day after. */
const overnight = show("Overnight", 240, DAY / MINUTE + 120);
const shopping = show("Shopping", -60, 480);

const guide: Guide = {
  downloadedAt: MIDNIGHT,
  programmes: {
    "7.1": [news, weather, film, overnight],
    "27.5": [shopping],
  },
};

describe("buildGuide", () => {
  test("puts each channel's programmes under its number", () => {
    const built = buildGuide(
      MIDNIGHT,
      [
        { id: "a", lcn: "7.1" },
        { id: "b", lcn: "5007" },
      ],
      [on("a", news), on("b", shopping), on("a", weather)],
    );

    expect(built).toEqual({
      downloadedAt: MIDNIGHT,
      programmes: { "7.1": [news, weather], "5007": [shopping] },
    });
    expect(guideSchema.parse(built)).toEqual(built);
  });

  // 4.1 and 104.1, and 27.5 and 29.6, on the real device.
  test("gives one id's programmes to every channel that has it", () => {
    const built = buildGuide(
      MIDNIGHT,
      [
        { id: "a", lcn: "27.5" },
        { id: "a", lcn: "29.6" },
      ],
      [on("a", shopping)],
    );

    expect(built.programmes).toEqual({
      "27.5": [shopping],
      "29.6": [shopping],
    });
  });

  test("puts programmes in order, whatever order they came in", () => {
    const built = buildGuide(
      MIDNIGHT,
      [{ id: "a", lcn: "7.1" }],
      [on("a", film), on("a", news), on("a", weather)],
    );

    expect(built.programmes["7.1"]).toEqual([news, weather, film]);
  });

  test("leaves out a programme that starts before the one ahead of it ends", () => {
    const repeat = show("News again", 0, 30);
    const early = show("Starts early", 45, 90);
    const built = buildGuide(
      MIDNIGHT,
      [{ id: "a", lcn: "7.1" }],
      [on("a", news), on("a", repeat), on("a", weather), on("a", early)],
    );

    expect(built.programmes["7.1"]).toEqual([news, weather]);
  });

  test("leaves out a programme the contract could not carry", () => {
    const built = buildGuide(
      MIDNIGHT,
      [{ id: "a", lcn: "7.1" }],
      [
        on("a", { ...news, title: "" }),
        on("a", show("Backwards", 60, 30)),
        on("a", show("No length", 60, 60)),
        on("a", { ...film, startsAt: film.startsAt + 0.5 }),
        on("a", weather),
      ],
    );

    expect(built.programmes["7.1"]).toEqual([weather]);
  });

  test("leaves out a channel whose number is not a channel number", () => {
    const built = buildGuide(
      MIDNIGHT,
      [
        { id: "a", lcn: "constructor" },
        { id: "a", lcn: "__proto__" },
        { id: "a", lcn: "7.1 " },
        { id: "a", lcn: "7.1" },
      ],
      [on("a", news)],
    );

    expect(Object.keys(built.programmes)).toEqual(["7.1"]);
  });

  test("leaves out a channel with no programmes, and programmes of no channel", () => {
    const built = buildGuide(
      MIDNIGHT,
      [
        { id: "a", lcn: "7.1" },
        { id: "nothing-on", lcn: "8.1" },
      ],
      [on("a", news), on("nobody", weather)],
    );

    expect(built.programmes).toEqual({ "7.1": [news] });
  });

  test("keeps the first of two channels with one number", () => {
    const built = buildGuide(
      MIDNIGHT,
      [
        { id: "a", lcn: "7.1" },
        { id: "b", lcn: "7.1" },
      ],
      [on("a", news), on("b", weather)],
    );

    expect(built.programmes).toEqual({ "7.1": [news] });
  });
});

describe("nowAndNext", () => {
  test("answers what is on and what follows it", () => {
    const answer = nowAndNext(guide, "7.1", MIDNIGHT + 10 * MINUTE);

    expect(answer).toEqual({ now: news, next: weather });
    expect(nowNextSchema.parse(answer)).toEqual(answer);
  });

  test("moves on at the moment a programme ends", () => {
    expect(nowAndNext(guide, "7.1", news.endsAt - 1).now).toBe(news);
    expect(nowAndNext(guide, "7.1", news.endsAt)).toEqual({
      now: weather,
      next: film,
    });
  });

  test("answers a programme that began before the guide was downloaded", () => {
    expect(nowAndNext(guide, "27.5", MIDNIGHT)).toEqual({
      now: shopping,
      next: null,
    });
  });

  test("has nothing on in a gap, and still says what comes after it", () => {
    expect(nowAndNext(guide, "7.1", film.endsAt + MINUTE)).toEqual({
      now: null,
      next: overnight,
    });
    // After the gap, across a gap.
    expect(nowAndNext(guide, "7.1", film.endsAt - 1)).toEqual({
      now: film,
      next: overnight,
    });
    // Before the guide's first programme.
    expect(nowAndNext(guide, "7.1", MIDNIGHT - HOUR)).toEqual({
      now: null,
      next: news,
    });
  });

  test("has no next for the last programme, and nothing once it has ended", () => {
    expect(nowAndNext(guide, "7.1", overnight.endsAt - 1)).toEqual({
      now: overnight,
      next: null,
    });
    expect(nowAndNext(guide, "7.1", overnight.endsAt)).toEqual({
      now: null,
      next: null,
    });
  });

  test.each(["55.12", "constructor", "toString", "__proto__"])(
    "has no titles for %s, which the guide knows nothing about",
    (channel) => {
      expect(nowAndNext(guide, channel, MIDNIGHT)).toEqual({
        now: null,
        next: null,
      });
    },
  );

  test("has no titles when there is no guide yet", () => {
    expect(nowAndNext(null, "7.1", MIDNIGHT)).toEqual({
      now: null,
      next: null,
    });
  });
});

describe("guideWindow", () => {
  const today = [MIDNIGHT, MIDNIGHT + DAY] as const;
  const tomorrow = [MIDNIGHT + DAY, MIDNIGHT + 2 * DAY] as const;

  test("answers one row per channel asked for, in that order", () => {
    const rows = guideWindow(guide, ["27.5", "7.1"], ...today);

    expect(rows).toEqual([
      { number: "27.5", programmes: [shopping] },
      { number: "7.1", programmes: [news, weather, film, overnight] },
    ]);
    for (const row of rows) expect(guideChannelSchema.parse(row)).toEqual(row);
  });

  // D29: each of the two day tabs shows what the guide holds for that day.
  test("gives a programme that crosses midnight to both days, whole", () => {
    expect(guideWindow(guide, ["7.1", "27.5"], ...tomorrow)).toEqual([
      { number: "7.1", programmes: [overnight] },
      { number: "27.5", programmes: [] },
    ]);
  });

  test("includes only what is on at some point in the window", () => {
    const titles = (from: Timestamp, to: Timestamp): string[] =>
      guideWindow(guide, ["7.1"], from, to).flatMap((row) =>
        row.programmes.map((programme) => programme.title),
      );

    // One that ends as the window starts, or starts as it ends, is not on.
    expect(titles(weather.startsAt, weather.endsAt)).toEqual(["Weather"]);
    expect(titles(weather.startsAt - 1, weather.endsAt + 1)).toEqual([
      "News",
      "Weather",
      "Film",
    ]);
    // Inside one programme.
    expect(titles(film.startsAt + MINUTE, film.startsAt + 2 * MINUTE)).toEqual([
      "Film",
    ]);
    // Inside the gap after the film.
    expect(titles(film.endsAt, overnight.startsAt)).toEqual([]);
    // Past where the guide ends.
    expect(titles(overnight.endsAt, overnight.endsAt + DAY)).toEqual([]);
  });

  test("keeps a channel the guide knows nothing about, without programmes", () => {
    expect(guideWindow(guide, ["55.12", "valueOf"], ...today)).toEqual([
      { number: "55.12", programmes: [] },
      { number: "valueOf", programmes: [] },
    ]);
  });

  test("keeps every channel, without programmes, when there is no guide yet", () => {
    expect(guideWindow(null, ["7.1", "27.5"], ...today)).toEqual([
      { number: "7.1", programmes: [] },
      { number: "27.5", programmes: [] },
    ]);
  });
});

describe("guideEndsAt", () => {
  test("is the end of the last programme on any channel", () => {
    expect(guideEndsAt(guide)).toBe(overnight.endsAt);
    expect(
      guideEndsAt({ ...guide, programmes: { "27.5": [shopping], "9.1": [] } }),
    ).toBe(shopping.endsAt);
  });

  test("is null without a guide, or with an empty one", () => {
    expect(guideEndsAt(null)).toBeNull();
    expect(guideEndsAt({ downloadedAt: MIDNIGHT, programmes: {} })).toBeNull();
  });
});

describe("guideDueAt", () => {
  const now = MIDNIGHT + HOUR;

  test("is 20 to 28 hours after the download, by the number drawn", () => {
    expect(guideDueAt(guide, now, 0)).toBe(MIDNIGHT + 20 * HOUR);
    expect(guideDueAt(guide, now, 0.5)).toBe(MIDNIGHT + 24 * HOUR);
    const latest = guideDueAt(guide, now, 1 - Number.EPSILON);
    expect(latest).toBeGreaterThan(MIDNIGHT + 27.99 * HOUR);
    expect(latest).toBeLessThan(MIDNIGHT + 28 * HOUR);
  });

  test("is a whole millisecond", () => {
    expect(Number.isInteger(guideDueAt(guide, now, 1 / 3))).toBe(true);
  });

  test("does not depend on when it is asked", () => {
    expect(guideDueAt(guide, MIDNIGHT + 3 * DAY, 0.5)).toBe(MIDNIGHT + DAY);
  });

  test("is now when there is no guide", () => {
    expect(guideDueAt(null, now, 0.5)).toBe(now);
  });

  test("is now when the guide was downloaded after what the clock reads", () => {
    expect(guideDueAt(guide, MIDNIGHT - 1, 0.5)).toBe(MIDNIGHT - 1);
  });
});

describe("guideRetryDelayMs", () => {
  test("starts at 5 minutes, doubles, and stops at 4 hours", () => {
    const minutes = [1, 2, 3, 4, 5, 6, 7, 8, 50].map(
      (failures) => guideRetryDelayMs(failures) / MINUTE,
    );

    expect(minutes).toEqual([5, 10, 20, 40, 80, 160, 240, 240, 240]);
  });
});

describe("guideSchema", () => {
  test("reads back a guide written as JSON", () => {
    expect(guideSchema.parse(JSON.parse(JSON.stringify(guide)))).toEqual(guide);
  });

  test.each([
    ["no download time", { programmes: {} }],
    ["a channel that is not a number", { ...guide, programmes: { x: [] } }],
    [
      "a programme without a title",
      { ...guide, programmes: { "7.1": [{ ...news, title: "" }] } },
    ],
  ])("refuses %s", (_, value) => {
    expect(guideSchema.safeParse(value).success).toBe(false);
  });
});
