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
import { at } from "./useKeepPlace";

/**
 * The drawer and the guide take the room under the top bar, so what is
 * playing gives way to them: it stays drawn, unseen and out of reach, so
 * that it fades as the panel arrives and leaves.
 */
const underPanel = (open: PlayerChromeProps["open"]) =>
  open === "drawer" || open === "guide" || undefined;

/**
 * The shades behind the chrome. They are drawn under the drawer and the
 * guide, which the chrome is drawn over, so they are apart from it.
 */
export function LandscapeShades({
  channel,
  open,
  controls,
}: Pick<PlayerChromeProps, "channel" | "open" | "controls">) {
  return (
    <div
      className={styles.layer}
      data-controls={controls}
      data-under-panel={underPanel(open)}
    >
      <div className={styles.shadeTop} />
      {channel && <div className={styles.shadeBottom} />}
    </div>
  );
}

/**
 * What sits over the picture on a phone turned sideways: the top bar, what
 * is playing and the controls. It hides when the viewer is still, as the
 * desktop's does, or at a tap on the picture.
 */
export function LandscapeChrome({
  channel,
  now,
  watching,
  muted,
  controls,
  open,
  paused = false,
  actions,
}: PlayerChromeProps) {
  const root = useRef<HTMLDivElement>(null);
  useIdle(root, {
    controls,
    hold: open !== null || paused,
    setControls: actions.setControls,
    tapHides: true,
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
  const covered = underPanel(open);

  return (
    <div
      ref={root}
      className={styles.layer}
      data-controls={controls}
      data-under-panel={covered}
    >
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
            {...at("channels")}
            {...opener("drawer", CHANNEL_DRAWER_ID, opening)}
          >
            Channels
          </PillButton>
          <PillButton
            variant="outline"
            size="sm"
            icon="guide"
            {...at("guide")}
            {...opener("guide", GUIDE_SHEET_ID, opening)}
          >
            Guide
          </PillButton>
        </div>
      </header>

      {/* Without a channel there is nothing to describe or control. */}
      {channel && (
        <div className={styles.bottom} inert={covered}>
          <div className={styles.row}>
            <div className={styles.playing}>
              <NowPlaying channel={channel} paused={paused} />
            </div>
            {/* No volume slider: a phone has its own buttons for that. */}
            <div className={styles.controls} role="group" aria-label="Controls">
              {muted ? (
                <UnmutePill
                  ref={sound}
                  {...at("sound")}
                  touch
                  onClick={() => actions.setMuted(false)}
                />
              ) : (
                <IconButton
                  ref={sound}
                  {...at("sound")}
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
          {channel.now && (
            <ProgrammeProgress programme={channel.now} now={now} />
          )}
        </div>
      )}
    </div>
  );
}
