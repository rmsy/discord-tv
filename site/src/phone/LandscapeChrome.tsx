import { useRef } from "react";
import {
  ControlRow,
  NowPlaying,
  ProgrammeProgress,
  TopBar,
  type PlayerChromeProps,
} from "../player/PlayerChrome";
import { useIdle } from "../player/useIdle";
import styles from "./LandscapeChrome.module.css";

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
  volume,
  controls,
  open,
  presentation,
  paused = false,
  placeBottom,
  actions,
}: PlayerChromeProps) {
  const root = useRef<HTMLDivElement>(null);
  useIdle(root, {
    controls,
    hold: open !== null || paused,
    setControls: actions.setControls,
    tapHides: true,
  });

  const covered = underPanel(open);

  return (
    <div
      ref={root}
      className={styles.layer}
      data-controls={controls}
      data-under-panel={covered}
    >
      {/* The count is plain text: the phone has no who is watching menu (D15). */}
      <TopBar
        watching={watching}
        watchingMenu={false}
        open={open}
        actions={actions}
      />

      {/* Without a channel there is nothing to describe or control. */}
      {channel && (
        <div
          ref={controls === "shown" && !covered ? placeBottom : undefined}
          className={styles.bottom}
          inert={covered}
        >
          <div className={styles.row}>
            <div className={styles.playing}>
              <NowPlaying channel={channel} paused={paused} titleSize="md" />
            </div>
            {/* No volume slider: a phone has its own buttons for that. */}
            <ControlRow
              muted={muted}
              volume={volume}
              canSetVolume={false}
              touch
              open={open}
              presentation={presentation}
              actions={actions}
            />
          </div>
          {channel.now && (
            <ProgrammeProgress programme={channel.now} now={now} />
          )}
        </div>
      )}
    </div>
  );
}
