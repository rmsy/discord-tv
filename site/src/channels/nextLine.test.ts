import type { Programme } from "@discord-tv/shared";
import { expect, it, vi } from "vitest";
import { nextLine } from "./nextLine";

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

/** A programme that starts at a time on December 7, 2026, in Chicago. */
function startingAt(time: string, title: string): Programme {
  const startsAt = Date.parse(`2026-12-07T${time}:00-06:00`);
  return { title, subtitle: null, startsAt, endsAt: startsAt + 30 * 60_000 };
}

it("says when the next programme starts and what it is", () => {
  expect(nextLine(startingAt("21:00", "Market Street"))).toBe(
    "Next at 9:00, Market Street",
  );
  expect(nextLine(startingAt("09:30", "The Big Draw"))).toBe(
    "Next at 9:30, The Big Draw",
  );
});

it("writes the time as the canvas does, with no AM or PM", () => {
  expect(nextLine(startingAt("00:05", "Late Movie"))).toBe(
    "Next at 12:05, Late Movie",
  );
});
