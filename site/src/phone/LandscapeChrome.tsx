import { useCallback, useRef } from "react";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";
import { GUIDE_SHEET_ID } from "../guide/GuideSheet";
import {
  NowPlaying,
  ProgrammeProgress,
  UnmutePill,
  type PlayerChromeProps,
} from "../player/PlayerChrome";
import { useIdle } from "../player/useIdle";
import { IconButton, PillButton, ViewerBadge } from "../ui";
import styles from "./LandscapeChrome.module.css";
import { opener } from "./opener";
import { PictureControls } from "./PictureControls";

/**
 * The drawer and the guide take the room under the top bar, so what is
 * playing gives way to them. Without a channel there is nothing to describe
 * or control, so only the top bar shows.
 */
const playingIn = ({
  channel,
  open,
}: Pick<PlayerChromeProps, "channel" | "open">) =>
  open === "drawer" || open === "guide" ? null : channel;

/**
 * The shades behind the chrome. They are drawn under the drawer and the
 * guide, which the chrome is drawn over, so they are apart from it.
 */
export function LandscapeShades(
  props: Pick<PlayerChromeProps, "channel" | "open" | "controls">,
) {
  return (
    <div className={styles.layer} data-controls={props.controls}>
      <div className={styles.shadeTop} />
      {playingIn(props) && <div className={styles.shadeBottom} />}
    </div>
  );
}

/**
 * What sits over the picture on a phone turned sideways: the top bar, what
 * is playing and the controls. It hides when the viewer is still, as the
 * desktop's does.
 */
export function LandscapeChrome({
  channel,
  now,
  watching,
  muted,
  controls,
  open,
  actions,
}: PlayerChromeProps) {
  const root = useRef<HTMLDivElement>(null);
  useIdle(root, {
    controls,
    hold: open !== null,
    setControls: actions.setControls,
  });

  // "Mute" and the invitation to unmute take each other's place. Focus that
  // was on the one taken away would be left nowhere, so it moves to the other.
  const hadFocus = useRef(false);
  const sound = useCallback((node: HTMLButtonElement) => {
    if (hadFocus.current && document.activeElement === document.body) {
      node.focus();
    }
    hadFocus.current = false;
    return () => {
      hadFocus.current = document.activeElement === node;
    };
  }, []);

  const opening = { open, actions };
  const playing = playingIn({ channel, open });

  return (
    <div ref={root} className={styles.layer} data-controls={controls}>
      <header className={styles.topBar}>
        <div className={styles.wordmark}>Discord TV</div>
        <div className={styles.cluster}>
          {/* Plain text: the phone has no who is watching menu (D15). */}
          {watching > 0 && (
            <ViewerBadge count={watching} className={styles.watching} />
          )}
          <PillButton
            variant="outline"
            size="sm"
            icon="channels"
            {...opener("drawer", CHANNEL_DRAWER_ID, opening)}
          >
            Channels
          </PillButton>
          <PillButton
            variant="outline"
            size="sm"
            icon="guide"
            {...opener("guide", GUIDE_SHEET_ID, opening)}
          >
            Guide
          </PillButton>
        </div>
      </header>

      {playing && (
        <div className={styles.bottom}>
          <div className={styles.row}>
            <div className={styles.playing}>
              <NowPlaying channel={playing} />
            </div>
            {/* No volume slider: a phone has its own buttons for that. */}
            <div className={styles.controls} role="group" aria-label="Controls">
              {muted ? (
                <UnmutePill
                  ref={sound}
                  touch
                  onClick={() => actions.setMuted(false)}
                />
              ) : (
                <IconButton
                  ref={sound}
                  icon="volume"
                  label="Mute"
                  onClick={() => actions.setMuted(true)}
                />
              )}
              <PictureControls
                open={open}
                actions={actions}
                audioClassName={styles.unmarked}
              />
            </div>
          </div>
          {playing.now && (
            <ProgrammeProgress programme={playing.now} now={now} />
          )}
        </div>
      )}
    </div>
  );
}
