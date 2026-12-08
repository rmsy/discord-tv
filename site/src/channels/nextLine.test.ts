import type { Programme } from "@discord-tv/shared";
import { expect, it } from "vitest";
import { nextLine } from "./nextLine";

/** A programme that starts at a time on this machine's own clock. */
function startingAt(hour: number, minute: number, title: string): Programme {
  const startsAt = new Date(2026, 11, 7, hour, minute).getTime();
  return { title, subtitle: null, startsAt, endsAt: startsAt + 30 * 60_000 };
}

it("says when the next programme starts and what it is", () => {
  expect(nextLine(startingAt(21, 0, "Market Street"))).toBe(
    "Next at 9:00, Market Street",
  );
  expect(nextLine(startingAt(9, 30, "The Big Draw"))).toBe(
    "Next at 9:30, The Big Draw",
  );
});

it("keeps both digits of the minutes", () => {
  expect(nextLine(startingAt(22, 5, "Postgame Report"))).toBe(
    "Next at 10:05, Postgame Report",
  );
});

it("calls midnight and noon 12:00", () => {
  expect(nextLine(startingAt(0, 0, "Late Movie"))).toBe(
    "Next at 12:00, Late Movie",
  );
  expect(nextLine(startingAt(12, 0, "Midday Report"))).toBe(
    "Next at 12:00, Midday Report",
  );
});
