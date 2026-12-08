// Stub left by ticket 9. Ticket 24 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type {
  ChannelNowNext,
  ChannelNumber,
  ViewerCounts,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface ChannelUnavailableProps {
  /**
   * The channel that could not be watched and the channels that are on
   * instead. Null while the prompt is not showing.
   */
  failure: { channel: ChannelNumber; joinable: ChannelNumber[] } | null;
  /** Every channel, for the titles of the ones that are on. */
  channels: ChannelNowNext[];
  viewers: ViewerCounts;
  /** The channel to stay on. Null when the viewer is not on one. */
  current: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "stay">;
}

/** "9.1 isn't available right now", with the channels that can be joined. */
export function ChannelUnavailable({ failure }: ChannelUnavailableProps) {
  if (!failure) return null;
  return (
    <p data-stub>
      Channel unavailable prompt (ticket 24): {failure.channel},{" "}
      {failure.joinable.length} channels to join
    </p>
  );
}
