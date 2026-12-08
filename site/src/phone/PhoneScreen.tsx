// Stub left by ticket 9. Ticket 26 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { ReactNode } from "react";
import type { ChannelDrawerProps } from "../channels/ChannelDrawer";
import type { GuideSheetProps } from "../guide/GuideSheet";
import type { CaptionsAudioProps } from "../menus/CaptionsAudio";
import type { PlayerChromeProps } from "../player/PlayerChrome";
import type { PhoneLayout } from "../player/PlayerScreen";

export interface PhoneScreenProps {
  layout: PhoneLayout;
  /**
   * The picture. Keep it at one place in the tree in both layouts, or
   * turning the phone starts the video again.
   */
  picture: ReactNode;
  /** What the desktop screen gives each of its parts, for the phone to lay out its own way. */
  chrome: PlayerChromeProps;
  drawer: ChannelDrawerProps;
  guide: GuideSheetProps;
  /** Null while there is no picture yet. */
  captionsAudio: CaptionsAudioProps | null;
}

/**
 * The phone's own arrangement of the player, upright and turned sideways.
 * The full page states and the prompts are drawn over it by PlayerScreen.
 */
export function PhoneScreen({ layout, picture, chrome }: PhoneScreenProps) {
  return (
    <>
      <div
        style={
          layout === "phonePortrait"
            ? { aspectRatio: "16 / 9" }
            : { position: "absolute", inset: 0 }
        }
      >
        {picture}
      </div>
      <p data-stub>
        Phone layouts (ticket 26): {layout},{" "}
        {chrome.channel?.number ?? "no channel"}
      </p>
    </>
  );
}
