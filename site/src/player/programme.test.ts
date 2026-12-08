import type { Programme } from "@discord-tv/shared";
import { describe, expect, it, vi } from "vitest";
import { untilLine } from "./programme";

/** A moment on December 7, 2026, on Chicago's clock. */
const at = (time: string) => Date.parse(`2026-12-07T${time}:00-06:00`);

const football: Programme = {
  title: "Friday Night Football",
  subtitle: "Harbor City at Lakeview",
  startsAt: at("19:00"),
  endsAt: at("22:00"),
};

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

describe("untilLine", () => {
  it("names the episode and when the programme ends", () => {
    expect(untilLine(football)).toBe("Harbor City at Lakeview, until 10:00 PM");
  });

  it("says only when it ends for a programme with no episode", () => {
    expect(untilLine({ ...football, subtitle: null })).toBe("Until 10:00 PM");
  });
});
