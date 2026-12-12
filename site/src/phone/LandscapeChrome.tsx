import { useRef } from "react";
import {
  ControlRow,
  GivesWay,
  NowPlaying,
  ProgrammeProgress,
  TopBar,
  type PlayerChromeProps,
} from "../player/PlayerChrome";
import { useIdle } from "../player/useIdle";
import styles from "./LandscapeChrome.module.css";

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
    <div className={styles.layer} data-controls={controls}>
      <div className={styles.shadeTop} />
      {channel && <GivesWay open={open} className={styles.shadeBottom} />}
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

  return (
    <div ref={root} className={styles.layer} data-controls={controls}>
      {/* The count is plain text: the phone has no who is watching menu (D15). */}
      <TopBar
        watching={watching}
        watchingMenu={false}
        open={open}
        actions={actions}
      />

      {/* Without a channel there is nothing to describe or control. */}
      {channel && (
        <GivesWay
          open={open}
          place={controls === "shown" ? placeBottom : undefined}
          className={styles.bottom}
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
        </GivesWay>
      )}
    </div>
  );
}
