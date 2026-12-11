import type { GuideChannel, Programme } from "@discord-tv/shared";
import { HOUR, MINUTE, NOW } from "@discord-tv/shared/fixtures";
import { describe, expect, it } from "vitest";
import {
  drawn,
  firstCell,
  halfHours,
  hasCell,
  isOnNow,
  moveFrom,
  onNowIn,
  readyFor,
  place,
  slotsFrom,
  type MoveKey,
} from "./timeline";

/** 8:00 PM on the fixtures' evening, which is on the hour. */
const EIGHT = NOW - 52 * MINUTE;

/** Programmes laid end to end from 8:00 PM, by their lengths in minutes. */
function programmes(...minutes: number[]): Programme[] {
  let startsAt = EIGHT;
  return minutes.map((length, index) => {
    const programme = {
      title: `Programme ${index + 1}`,
      subtitle: null,
      startsAt,
      endsAt: startsAt + length * MINUTE,
    };
    startsAt = programme.endsAt;
    return programme;
  });
}

const rows: GuideChannel[] = [
  { number: "5.1", programmes: programmes(60, 60, 60) },
  { number: "7.1", programmes: programmes(180) },
  { number: "8.1", programmes: [] },
  { number: "9.1", programmes: programmes(90, 30) },
];
const cell = (channel: string, minutes: number) => ({
  channel,
  startsAt: EIGHT + minutes * MINUTE,
});

describe("halfHours", () => {
  it("marks every half hour of the window", () => {
    expect(halfHours(EIGHT, EIGHT + 2 * HOUR)).toEqual([
      EIGHT,
      EIGHT + 30 * MINUTE,
      EIGHT + 60 * MINUTE,
      EIGHT + 90 * MINUTE,
    ]);
  });

  it("starts at the first half hour of a window that opens between two", () => {
    expect(halfHours(EIGHT + 10 * MINUTE, EIGHT + HOUR)).toEqual([
      EIGHT + 30 * MINUTE,
    ]);
  });
});

it("measures the timeline in half hours", () => {
  expect(slotsFrom(EIGHT, EIGHT + 45 * MINUTE)).toBe(1.5);
});

describe("place", () => {
  const [first, second, third] = programmes(60, 45, 75);
  if (!first || !second || !third) throw new Error("No programmes");
  const from = EIGHT + 30 * MINUTE;
  const to = EIGHT + 150 * MINUTE;

  it("puts a programme where it starts, as wide as it is long", () => {
    expect(place(second, from, to)).toEqual({ start: 1, span: 1.5 });
  });

  it("leaves out what is before the window", () => {
    expect(place(first, from, to)).toEqual({ start: 0, span: 1 });
  });

  it("leaves out what is after the window", () => {
    expect(place(third, from, to)).toEqual({ start: 2.5, span: 1.5 });
  });
});

describe("drawn", () => {
  // 8:00 PM to 11:00 PM.
  const to = EIGHT + 3 * HOUR;
  const titles = (listed: GuideChannel[], from = EIGHT) =>
    drawn(listed, from, to)[0]?.programmes.map(({ title }) => title);

  it("leaves out a programme with less than three minutes in the window", () => {
    // In a window that opens at 8:30 PM, the first has a minute left in it,
    // and the last starts two minutes before it closes.
    const listed = [{ number: "11.1", programmes: programmes(31, 30, 117, 2) }];
    expect(titles(listed, EIGHT + 30 * MINUTE)).toEqual([
      "Programme 2",
      "Programme 3",
    ]);
  });

  it("leaves out a short programme inside the window", () => {
    const listed = [{ number: "5.1", programmes: programmes(58, 2, 120) }];
    expect(titles(listed)).toEqual(["Programme 1", "Programme 3"]);
  });

  it("keeps a programme with three minutes or more in the window", () => {
    const listed = [{ number: "5.1", programmes: programmes(3, 177) }];
    expect(drawn(listed, EIGHT, to)).toEqual(listed);
  });

  it("hands back a row it leaves as it was", () => {
    expect(drawn(rows, EIGHT, to)[0]).toBe(rows[0]);
  });
});

describe("what chooses a channel", () => {
  // In a window from 8:30 to 10:00 PM.
  const from = EIGHT + 30 * MINUTE;
  const to = EIGHT + 2 * HOUR;
  /** The title of what chooses the channel at `minutes` past 8:00 PM. */
  function chooser(listed: Programme[], minutes: number) {
    const rows = [{ number: "11.1", programmes: listed }];
    const now = EIGHT + minutes * MINUTE;
    const [row] = readyFor(rows, drawn(rows, from, to), now);
    return row && onNowIn(row, now)?.title;
  }

  it("is what is on now", () => {
    expect(chooser(programmes(31, 30, 60), 31)).toBe("Programme 2");
    expect(chooser(programmes(31, 30, 60), 65)).toBe("Programme 3");
  });

  it("is the next programme drawn while what is on is too short to draw", () => {
    expect(chooser(programmes(31, 30, 60), 30.5)).toBe("Programme 2");
  });

  it("passes over a run of short programmes", () => {
    // 8:29 to 8:31, 8:31 to 8:33, then 8:33 to 9:00.
    const listed = programmes(29, 2, 2, 27, 60).slice(1);
    expect(chooser(listed, 30)).toBe("Programme 4");
  });

  it("is what is on, drawn after all, when nothing is drawn after it", () => {
    // 9:58 to 10:30 PM has two minutes in the window.
    const listed = programmes(118, 32);
    const rows = [{ number: "11.1", programmes: listed }];
    const now = EIGHT + 119 * MINUTE;
    const [row] = readyFor(rows, drawn(rows, from, to), now);
    expect(row?.programmes.map(({ title }) => title)).toEqual([
      "Programme 1",
      "Programme 2",
    ]);
    expect(row && onNowIn(row, now)?.title).toBe("Programme 2");
  });

  it("is what is on, drawn after all, when what follows starts later", () => {
    // 8:29 to 8:31, nothing until 8:40, then 8:40 to 10:00.
    const listed = programmes(29, 2, 9, 80).filter((_, index) => index !== 2);
    expect(chooser(listed, 30)).toBe("Programme 2");
  });

  it("is nothing while nothing is on", () => {
    // Nothing is listed from 9:00 to 9:02 PM.
    const listed = programmes(60, 60);
    const later = listed.map((programme, index) =>
      index === 1
        ? { ...programme, startsAt: programme.startsAt + 2 * MINUTE }
        : programme,
    );
    expect(chooser(later, 61)).toBe(undefined);
  });

  it("leaves a row with what is on drawn as it was", () => {
    const rows = [{ number: "5.1", programmes: programmes(60, 60) }];
    const shown = drawn(rows, from, to);
    expect(readyFor(rows, shown, EIGHT + 40 * MINUTE)[0]).toBe(shown[0]);
  });
});

it("counts a programme as on from its start until its end", () => {
  const [programme] = programmes(60);
  if (!programme) throw new Error("No programme");
  expect(isOnNow(programme, EIGHT - 1)).toBe(false);
  expect(isOnNow(programme, EIGHT)).toBe(true);
  expect(isOnNow(programme, EIGHT + HOUR - 1)).toBe(true);
  expect(isOnNow(programme, EIGHT + HOUR)).toBe(false);
});

it("knows the cells the guide holds", () => {
  expect(hasCell(rows, cell("5.1", 60))).toBe(true);
  expect(hasCell(rows, cell("5.1", 30))).toBe(false);
  expect(hasCell(rows, cell("8.1", 0))).toBe(false);
});

describe("firstCell", () => {
  it("is what is on now on the channel on screen", () => {
    expect(firstCell(rows, "5.1", EIGHT + 70 * MINUTE)).toEqual(
      cell("5.1", 60),
    );
  });

  it("is that channel's next programme when none of them is on", () => {
    // Nothing is listed between 9:30 and 10:00 PM.
    const gap = [{ number: "9.1", programmes: programmes(90, 30).slice(0, 1) }];
    const later = {
      title: "Later",
      subtitle: null,
      startsAt: EIGHT + 2 * HOUR,
      endsAt: EIGHT + 3 * HOUR,
    };
    gap[0]?.programmes.push(later);
    expect(firstCell(gap, "9.1", EIGHT + 100 * MINUTE)).toEqual(
      cell("9.1", 120),
    );
  });

  it("is that channel's first programme when none of them is on", () => {
    expect(firstCell(rows, "9.1", EIGHT - HOUR)).toEqual(cell("9.1", 0));
  });

  it("is on the next channel with programmes when the channel on screen has none", () => {
    expect(firstCell(rows, "8.1", EIGHT + 70 * MINUTE)).toEqual(cell("9.1", 0));
  });

  it("is on the one before when no later channel has programmes", () => {
    const ending = [...rows, { number: "11.1", programmes: [] }];
    expect(firstCell(ending, "11.1", EIGHT + 100 * MINUTE)).toEqual(
      cell("9.1", 90),
    );
  });

  it("is on the first channel with programmes when no channel is on screen", () => {
    expect(firstCell(rows, null, EIGHT)).toEqual(cell("5.1", 0));
    expect(firstCell(rows, "1.1", EIGHT)).toEqual(cell("5.1", 0));
  });

  it("is nothing when the guide is empty", () => {
    expect(firstCell([{ number: "8.1", programmes: [] }], "8.1", EIGHT)).toBe(
      null,
    );
  });
});

describe("moveFrom", () => {
  const from = (channel: string, minutes: number, key: MoveKey, at = minutes) =>
    moveFrom(rows, cell(channel, minutes), key, EIGHT + at * MINUTE);

  it("steps along the channel and stops at its ends", () => {
    expect(from("5.1", 60, "ArrowRight")).toEqual(cell("5.1", 120));
    expect(from("5.1", 60, "ArrowLeft")).toEqual(cell("5.1", 0));
    expect(from("5.1", 120, "ArrowRight")).toBe(null);
    expect(from("5.1", 0, "ArrowLeft")).toBe(null);
  });

  it("goes to the ends of the channel", () => {
    expect(from("5.1", 60, "Home")).toEqual(cell("5.1", 0));
    expect(from("5.1", 60, "End")).toEqual(cell("5.1", 120));
    expect(from("5.1", 0, "Home")).toBe(null);
  });

  it("goes up and down to what is on at the same time", () => {
    expect(from("5.1", 60, "ArrowDown")).toEqual(cell("7.1", 0));
    expect(from("7.1", 0, "ArrowUp", 130)).toEqual(cell("5.1", 120));
  });

  it("passes over a channel with no programmes", () => {
    expect(from("7.1", 0, "ArrowDown", 100)).toEqual(cell("9.1", 90));
    expect(from("9.1", 0, "ArrowUp")).toEqual(cell("7.1", 0));
  });

  it("goes to a channel's last programme when its guide has ended by then", () => {
    expect(from("7.1", 0, "ArrowDown", 150)).toEqual(cell("9.1", 90));
  });

  it("stops at the first and last channel", () => {
    expect(from("5.1", 0, "ArrowUp")).toBe(null);
    expect(from("9.1", 0, "ArrowDown")).toBe(null);
  });

  it("goes nowhere from a cell the guide does not hold", () => {
    expect(from("5.1", 30, "ArrowRight")).toBe(null);
    expect(from("1.1", 0, "ArrowDown")).toBe(null);
  });
});
