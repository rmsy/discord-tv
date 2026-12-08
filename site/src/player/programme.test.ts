import type { Programme } from "@discord-tv/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formatTime, untilLine } from "./programme";

/** A moment on December 7, 2026, on Chicago's clock. */
const at = (time: string) => Date.parse(`2026-12-07T${time}:00-06:00`);

const football: Programme = {
  title: "Friday Night Football",
  subtitle: "Harbor City at Lakeview",
  startsAt: at("19:00"),
  endsAt: at("22:00"),
};

// Times show on the viewer's own clock, so the tests pick where the viewer is.
beforeAll(() => {
  vi.stubEnv("TZ", "America/Chicago");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("formatTime", () => {
  it("writes a time as the design does", () => {
    expect(formatTime(at("22:00"))).toBe("10:00 PM");
    expect(formatTime(at("09:05"))).toBe("9:05 AM");
    expect(formatTime(at("00:30"))).toBe("12:30 AM");
    expect(formatTime(at("12:00"))).toBe("12:00 PM");
  });

  it("leaves out the half of the day when short", () => {
    expect(formatTime(at("19:00"), true)).toBe("7:00");
    expect(formatTime(at("00:30"), true)).toBe("12:30");
  });

  it("follows the viewer's clock", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(formatTime(at("22:00"))).toBe("11:00 PM");
    vi.stubEnv("TZ", "America/Chicago");
  });
});

describe("untilLine", () => {
  it("names the episode and when the programme ends", () => {
    expect(untilLine(football)).toBe("Harbor City at Lakeview, until 10:00 PM");
  });

  it("says only when it ends for a programme with no episode", () => {
    expect(untilLine({ ...football, subtitle: null })).toBe("Until 10:00 PM");
  });
});
