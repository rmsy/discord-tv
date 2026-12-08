import type { Timestamp } from "@discord-tv/shared";

const half = (hours: number) => (hours < 12 ? "AM" : "PM");

/** Which half of the day a moment falls in, on the viewer's own clock. */
export function halfOfDay(at: Timestamp): "AM" | "PM" {
  return half(new Date(at).getHours());
}

/**
 * A time of day on the viewer's own clock, as the design writes it: 12
 * hours, no leading zero, "10:00 PM". Pass `amPm: false` where a screen's
 * canvas leaves the half of the day out, for "10:00". Always these words,
 * whatever the browser's language.
 */
export function formatTime(
  at: Timestamp,
  { amPm = true }: { amPm?: boolean } = {},
): string {
  const date = new Date(at);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const time = `${hours % 12 || 12}:${minutes}`;
  return amPm ? `${time} ${half(hours)}` : time;
}
