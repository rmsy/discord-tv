// Stub left by ticket 9. Ticket 25 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { Timestamp } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface OfflineProps {
  /** Who to reach out to. */
  contactName: string;
  /** When the page last tried the home server. */
  lastCheckedAt: Timestamp;
  actions: Pick<PlayerActions, "checkNow">;
}

/** The whole page when the home server does not answer. */
export function Offline({ contactName }: OfflineProps) {
  return <p data-stub>Offline (ticket 25): reach out to {contactName}</p>;
}
