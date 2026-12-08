import type { Timestamp } from "@discord-tv/shared";
import { clock } from "./clock";

/**
 * The half of the day a moment falls in as the viewer's browser writes it,
 * such as "PM", or nothing on a 24 hour clock.
 */
export function dayPeriod(at: Timestamp): string | undefined {
  return clock.formatToParts(at).find((part) => part.type === "dayPeriod")
    ?.value;
}

/**
 * A time of day as the viewer's browser writes it, in their language and on
 * their own clock: "10:00 PM" in the US, "22:00" in much of the world. Pass
 * `amPm: false` where a screen's canvas leaves the half of the day out, for
 * "10:00". A 24 hour clock has no half of the day to leave out.
 */
export function formatTime(
  at: Timestamp,
  { amPm = true }: { amPm?: boolean } = {},
): string {
  if (amPm) return clock.format(at);
  return clock
    .formatToParts(at)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
}
