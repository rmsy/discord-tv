import { useRef, type ReactNode } from "react";
import {
  ChannelDrawer,
  type ChannelDrawerProps,
} from "../channels/ChannelDrawer";
import type { GuideSheetProps } from "../guide/GuideSheet";
import {
  captionsAudioId,
  TrackChoices,
  type CaptionsAudioProps,
} from "../menus/CaptionsAudio";
import { UnmutePill, type PlayerChromeProps } from "../player/PlayerChrome";
import { Stopped } from "../player/Stopped";
import type { PhoneLayout } from "../player/PlayerScreen";
import { BottomSheet, cx, PillButton } from "../ui";
import { LandscapeChrome, LandscapeShades } from "./LandscapeChrome";
import { PhoneGuide } from "./PhoneGuide";
import styles from "./PhoneScreen.module.css";
import { PortraitPlayer } from "./PortraitPlayer";
import { at, useKeepPlace } from "./useKeepPlace";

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
  /**
   * The layer the captions are drawn in over the shades. Only sideways has
   * shades over the picture: upright the captions stay on it.
   */
  captionLayer: ReactNode;
}

/**
 * The phone's own arrangement of the player, upright and turned sideways.
 * The full page states and the prompts are drawn over it by PlayerScreen.
 *
 * Upright, the picture is at the top and everything else is on the page
 * under it. Sideways, the picture fills the screen and the rest lies over
 * it, as on a desktop. The picture, the guide and the menu of tracks keep
 * their places in the tree, so turning the phone does not start them again.
 * Focus on a part that only one layout draws moves to the same control in
 * the other, or near it.
 */
export function PhoneScreen({
  layout,
  picture,
  chrome,
  drawer,
  guide,
  captionsAudio,
  captionLayer,
}: PhoneScreenProps) {
  const sideways = layout === "phoneLandscape";
  const { channel, muted, paused, actions } = chrome;
  const under = useRef<HTMLDivElement>(null);
  const keepPlace = useKeepPlace(under, sideways);

  return (
    <div
      className={cx(styles.phone, sideways && styles.sideways)}
      {...keepPlace}
    >
      <div className={styles.picture}>
        {picture}
        {!sideways && paused && <Stopped onPlay={actions.play} />}
        {/* Sideways the invitation is among the controls. */}
        {!sideways && channel && muted && (
          <div className={styles.invitation}>
            <UnmutePill
              touch
              {...at("sound")}
              onClick={() => actions.setMuted(false)}
            />
          </div>
        )}
      </div>

      {/* Sideways, from the back: the shades, the drawer, the guide, and the
          chrome, whose top bar stays in reach over both. */}
      <div ref={under} className={styles.under}>
        {sideways ? (
          <>
            <LandscapeShades {...chrome} />
            {captionLayer}
            {/* Over the shades, which would grey its button. */}
            {paused && <Stopped over={chrome.open} onPlay={actions.play} />}
          </>
        ) : (
          // The guide covers the page under the picture while it is open.
          <PortraitPlayer
            chrome={chrome}
            list={drawer}
            covered={guide.guide !== null}
          />
        )}
        {/* Upright the channels are on the page, so there is no drawer. */}
        {sideways && <ChannelDrawer {...drawer} />}
        <PhoneGuide sideways={sideways} {...guide} />
        {sideways && <LandscapeChrome {...chrome} />}
      </div>

      {captionsAudio && <TracksSheet {...captionsAudio} />}
    </div>
  );
}

/** The captions and the audio tracks, in a sheet over the dimmed page. */
function TracksSheet({ open, actions, ...choices }: CaptionsAudioProps) {
  return (
    <BottomSheet
      variant="modal"
      open={open}
      label="Captions and audio"
      id={captionsAudioId}
      onClose={actions.close}
      className={styles.tracks}
    >
      <TrackChoices {...choices} actions={actions} />
      <PillButton variant="solid" size="lg" stretch onClick={actions.close}>
        Done
      </PillButton>
    </BottomSheet>
  );
}
