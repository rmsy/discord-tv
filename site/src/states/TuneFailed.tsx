// Stub left by ticket 9. Ticket 25 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { ChannelNumber } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface TuneFailedProps {
  /** The channel that could not be watched. Null while this is not showing. */
  channel: ChannelNumber | null;
  /** The channel to stay on. Null when the viewer is not on one (D11). */
  stayOn: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "stay">;
}

/** The whole page when a channel could not be tuned. */
export function TuneFailed({ channel, stayOn }: TuneFailedProps) {
  if (channel === null) return null;
  return (
    <p data-stub>
      Failed tune (ticket 25): {channel}, stay on {stayOn ?? "nothing"}
    </p>
  );
}
