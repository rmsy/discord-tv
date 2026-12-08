// Stub left by ticket 9. Ticket 19 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { ChannelNowNext, Timestamp } from "@discord-tv/shared";
import type { Controls, Panel, PlayerActions } from "./PlayerScreen";

export interface PlayerChromeProps {
  /** The channel on screen. Null while there is no picture yet. */
  channel: ChannelNowNext | null;
  /** The wall clock, for how far through the programme is. */
  now: Timestamp;
  /** How many are watching across every channel: the top bar's "5 watching". */
  watching: number;
  muted: boolean;
  /** From 0 to 1. */
  volume: number;
  /** True on a touch screen, where the invitation reads "Tap to unmute". */
  touch: boolean;
  controls: Controls;
  /**
   * What is open. Beside the drawer the now playing block shrinks to the
   * bottom left, with the controls beneath it and no progress bar (ticket
   * 20). Under the guide only the top bar stays (ticket 21). The control
   * that opened a menu is marked while it is open (ticket 22).
   */
  open: Panel | null;
  actions: Pick<
    PlayerActions,
    | "setMuted"
    | "setVolume"
    | "togglePictureInPicture"
    | "toggleFullScreen"
    | "setControls"
    | "open"
    | "close"
  >;
}

/**
 * What sits over the picture: the top bar, what is playing and the controls.
 * It is drawn above the drawer and the guide sheet, so it must let presses
 * through everywhere but on its own controls.
 */
export function PlayerChrome({
  channel,
  watching,
  controls,
}: PlayerChromeProps) {
  return (
    <p data-stub>
      Player chrome (ticket 19): {channel?.number ?? "no channel"}, {watching}{" "}
      watching, controls {controls}
    </p>
  );
}
