import { beforeEach, describe, expect, it, vi } from "vitest";
import { dayPeriod, formatTime } from "./time";

/** The browser's formatter for a viewer with this language and time zone. */
const browser = (locale: string, timeZone = "America/Chicago") =>
  new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });

const viewer = vi.hoisted(() => ({
  clock: null as unknown as Intl.DateTimeFormat,
}));
vi.mock("./clock", () => ({
  get clock() {
    return viewer.clock;
  },
}));

beforeEach(() => {
  viewer.clock = browser("en-US");
});

/** A moment on December 7, 2026, on Chicago's clock. */
const at = (time: string) => Date.parse(`2026-12-07T${time}:00-06:00`);

describe("formatTime in a US browser", () => {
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
});

describe("formatTime follows the browser", () => {
  it("writes a 24 hour clock where the viewer's language does", () => {
    viewer.clock = browser("en-GB");
    // Whether the hour has a leading zero is up to the browser.
    expect(formatTime(at("09:05"))).toMatch(/^0?9:05$/);
    expect(formatTime(at("22:00"))).toBe("22:00");
    expect(formatTime(at("00:30"))).toMatch(/^0?0:30$/);
    expect(formatTime(at("22:00"), { amPm: false })).toBe("22:00");
  });

  it("leaves out the half of the day wherever the language puts it", () => {
    viewer.clock = browser("ko-KR");
    // Korean writes it first ("오후 10:00"); some engines know only "PM".
    expect(formatTime(at("22:00"))).toMatch(/^\S+ 10:00$/);
    expect(formatTime(at("22:00"), { amPm: false })).toBe("10:00");
  });

  it("uses the viewer's time zone", () => {
    viewer.clock = browser("en-US", "America/New_York");
    expect(formatTime(at("22:00"))).toBe("11:00 PM");
  });
});

describe("dayPeriod", () => {
  it("turns at noon and at midnight", () => {
    expect(dayPeriod(at("00:00"))).toBe("AM");
    expect(dayPeriod(at("11:59"))).toBe("AM");
    expect(dayPeriod(at("12:00"))).toBe("PM");
    expect(dayPeriod(at("23:59"))).toBe("PM");
  });

  it("is nothing on a 24 hour clock", () => {
    viewer.clock = browser("en-GB");
    expect(dayPeriod(at("22:00"))).toBeUndefined();
  });
});
