import type { ChannelNumber } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";
import { ChannelUnavailable } from "../prompts/ChannelUnavailable";

export interface UnavailableProps {
  /** The channel that could not be watched. Null while this is not showing. */
  channel: ChannelNumber | null;
  /** The channel to stay on. Null when the viewer is not on one (D11). */
  stayOn: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "stay" | "open">;
}

/**
 * No signal and a failed tune read the same: the channel unavailable prompt
 * with no channels to join (D11). "9.1 isn't available right now", with
 * "Stay on 7.1" and "Try 9.1 again", or "Channels" and "Try again" with
 * nothing to stay on.
 */
export function Unavailable({ channel, stayOn, actions }: UnavailableProps) {
  return (
    <ChannelUnavailable
      failure={channel === null ? null : { channel, joinable: [] }}
      channels={[]}
      viewers={{}}
      current={stayOn}
      actions={actions}
    />
  );
}
