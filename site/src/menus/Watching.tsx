// Stub left by ticket 9. Ticket 23 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type {
  ChannelNowNext,
  ChannelNumber,
  ViewerCounts,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface WatchingProps {
  open: boolean;
  /** Every channel, for the titles of the ones being watched. */
  channels: ChannelNowNext[];
  /** How many are watching each channel. A channel nobody watches is left out. */
  viewers: ViewerCounts;
  /** The viewer's own channel. Null while there is no picture yet. */
  current: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "close">;
}

/** The menu that shows which channels friends are on. Not on the phone (D15). */
export function Watching({ open, viewers }: WatchingProps) {
  if (!open) return null;
  return (
    <p data-stub>
      Who is watching menu (ticket 23): {Object.keys(viewers).length} channels
    </p>
  );
}
