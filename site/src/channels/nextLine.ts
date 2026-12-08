import type { Programme } from "@discord-tv/shared";

/**
 * The line under a row's title, such as "Next at 9:00, Market Street", on the
 * viewer's own clock. The time is always within a few hours, so it carries no
 * AM or PM, as on the canvas.
 */
export function nextLine(next: Programme): string {
  const at = new Date(next.startsAt);
  const minutes = String(at.getMinutes()).padStart(2, "0");
  return `Next at ${at.getHours() % 12 || 12}:${minutes}, ${next.title}`;
}
