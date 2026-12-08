import type { Programme } from "@discord-tv/shared";
import { formatTime } from "../ui";

/** The line under the title: "Harbor City at Lakeview, until 10:00 PM". */
export function untilLine({ subtitle, endsAt }: Programme): string {
  const time = formatTime(endsAt);
  return subtitle ? `${subtitle}, until ${time}` : `Until ${time}`;
}
