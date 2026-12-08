import type { Programme, Timestamp } from "@discord-tv/shared";

/**
 * A time on the viewer's own clock: "10:00 PM", or "10:00" when `short`.
 * Always in the words of the design, whatever the browser's language.
 */
export function formatTime(at: Timestamp, short = false): string {
  const date = new Date(at);
  const hour = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const time = `${hour % 12 || 12}:${minutes}`;
  return short ? time : `${time} ${hour < 12 ? "AM" : "PM"}`;
}

/** The line under the title: "Harbor City at Lakeview, until 10:00 PM". */
export function untilLine({ subtitle, endsAt }: Programme): string {
  const time = formatTime(endsAt);
  return subtitle ? `${subtitle}, until ${time}` : `Until ${time}`;
}
