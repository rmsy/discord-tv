// Stub left by ticket 9. Ticket 21 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type {
  ChannelNowNext,
  ChannelNumber,
  GuideResponse,
  Timestamp,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface GuideSheetProps {
  /** The day the sheet is on and what the guide holds for it. Null while the sheet is closed. */
  guide: {
    /** 0 is today, 1 is tomorrow. */
    day: number;
    window: GuideResponse;
  } | null;
  /** Every channel, for the names beside the rows. */
  channels: ChannelNowNext[];
  /** The channel on screen. Null while there is no picture yet. */
  current: ChannelNumber | null;
  /** The wall clock, for the clock and the line that marks the present. */
  now: Timestamp;
  actions: Pick<PlayerActions, "tune" | "setGuideDay" | "close">;
}

/** The guide: a sheet over the lower half that leaves the picture playing. */
export function GuideSheet({ guide }: GuideSheetProps) {
  if (!guide) return null;
  return (
    <p data-stub>
      Guide sheet (ticket 21): day {guide.day}, {guide.window.channels.length}{" "}
      channels
    </p>
  );
}
