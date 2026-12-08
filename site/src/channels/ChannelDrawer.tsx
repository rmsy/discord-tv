// Stub left by ticket 9. Ticket 20 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type {
  Availability,
  ChannelNowNext,
  ChannelNumber,
  DrawerTab,
  ViewerCounts,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface ChannelDrawerProps {
  open: boolean;
  /** Every channel, in the order they are listed. */
  channels: ChannelNowNext[];
  /** The channel on screen. Null while there is no picture yet. */
  current: ChannelNumber | null;
  viewers: ViewerCounts;
  /** Which channels can be watched right now. The rest are dimmed. */
  availability: Availability;
  favorites: ChannelNumber[];
  tab: DrawerTab;
  actions: Pick<
    PlayerActions,
    "tune" | "toggleFavorite" | "setDrawerTab" | "close"
  >;
}

/** The side drawer that lists the channels. */
export function ChannelDrawer({ open, tab, channels }: ChannelDrawerProps) {
  if (!open) return null;
  return (
    <p data-stub>
      Channel drawer (ticket 20): {tab}, {channels.length} channels
    </p>
  );
}
