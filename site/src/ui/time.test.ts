import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formatTime, halfOfDay } from "./time";

/** A moment on December 7, 2026, on Chicago's clock. */
const at = (time: string) => Date.parse(`2026-12-07T${time}:00-06:00`);

// Times show on the viewer's own clock, so the tests pick where the viewer is.
beforeAll(() => {
  vi.stubEnv("TZ", "America/Chicago");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("formatTime", () => {
  it("writes the morning and the evening", () => {
    expect(formatTime(at("09:30"))).toBe("9:30 AM");
    expect(formatTime(at("22:00"))).toBe("10:00 PM");
  });

  it("calls midnight 12 AM and noon 12 PM", () => {
    expect(formatTime(at("00:00"))).toBe("12:00 AM");
    expect(formatTime(at("00:30"))).toBe("12:30 AM");
    expect(formatTime(at("12:00"))).toBe("12:00 PM");
    expect(formatTime(at("12:45"))).toBe("12:45 PM");
  });

  it("keeps both digits of minutes below ten", () => {
    expect(formatTime(at("09:05"))).toBe("9:05 AM");
    expect(formatTime(at("21:00"))).toBe("9:00 PM");
  });

  it("leaves out AM or PM when asked", () => {
    expect(formatTime(at("09:05"), { amPm: false })).toBe("9:05");
    expect(formatTime(at("19:00"), { amPm: false })).toBe("7:00");
    expect(formatTime(at("00:00"), { amPm: false })).toBe("12:00");
    expect(formatTime(at("12:00"), { amPm: false })).toBe("12:00");
  });

  it("follows the viewer's clock", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(formatTime(at("22:00"))).toBe("11:00 PM");
    vi.stubEnv("TZ", "America/Chicago");
  });
});

describe("halfOfDay", () => {
  it("turns at noon and at midnight", () => {
    expect(halfOfDay(at("00:00"))).toBe("AM");
    expect(halfOfDay(at("11:59"))).toBe("AM");
    expect(halfOfDay(at("12:00"))).toBe("PM");
    expect(halfOfDay(at("23:59"))).toBe("PM");
  });
});
