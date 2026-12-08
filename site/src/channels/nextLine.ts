import type { Programme } from "@discord-tv/shared";
import { formatTime } from "../ui";

/**
 * The line under a row's title, such as "Next at 9:00, Market Street", on the
 * viewer's own clock. The time is always within a few hours, so it carries no
 * AM or PM, as on the canvas.
 */
export function nextLine(next: Programme): string {
  return `Next at ${formatTime(next.startsAt, { amPm: false })}, ${next.title}`;
}
