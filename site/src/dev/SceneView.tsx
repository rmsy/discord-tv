import type { Scene } from "@discord-tv/shared/fixtures";
import type { Layout, PlayerActions } from "../player/PlayerScreen";
import type { PresentationState } from "../player/presentation";
import { useMemo } from "react";
import { PlayerScreen } from "../player/PlayerScreen";
import { findLogos, Logos } from "../ui";
import { CaptionBox } from "../video/Picture";
import { standInLogo } from "./logos";
import styles from "./SceneView.module.css";

const log =
  (action: string) =>
  (...given: unknown[]) =>
    console.info("action", action, ...given);

/**
 * Stands in for the page: every action a screen asks for is written to the
 * console and nothing else happens, so a scene stays as its fixture has it.
 */
const logged: PlayerActions = {
  tune: log("tune"),
  stay: log("stay"),
  play: log("play"),
  setMuted: log("setMuted"),
  setVolume: log("setVolume"),
  togglePictureInPicture: log("togglePictureInPicture"),
  toggleFullScreen: log("toggleFullScreen"),
  setControls: log("setControls"),
  open: log("open"),
  close: log("close"),
  setDrawerTab: log("setDrawerTab"),
  toggleFavorite: log("toggleFavorite"),
  setGuideDay: log("setGuideDay"),
  setCaptionTrack: log("setCaptionTrack"),
  setAudioTrack: log("setAudioTrack"),
  keepWatching: log("keepWatching"),
  stop: log("stop"),
  checkNow: log("checkNow"),
};

export interface SceneViewProps {
  scene: Scene;
  layout: Layout;
  touch: boolean;
  /** Left out, the picture is in the page, as the artboards draw it. */
  presentation?: PresentationState;
  /** The picture is stopped and waits for the viewer. Left out, it plays. */
  paused?: boolean;
}

/**
 * One fixture scene drawn by `PlayerScreen`, with a still in place of the
 * video and stand-in pictures for the channels' logos.
 */
export function SceneView({
  scene,
  layout,
  touch,
  presentation,
  paused,
}: SceneViewProps) {
  const picture = scene.access === "granted" ? scene.picture : null;
  const logos = useMemo(
    () =>
      findLogos(scene.access === "granted" ? scene.channels : [], standInLogo),
    [scene],
  );
  return (
    <Logos value={logos}>
      <PlayerScreen
        layout={layout}
        touch={touch}
        state={scene}
        actions={logged}
        presentation={presentation}
        paused={paused}
        video={
          // `data-still` lets a check put another picture in its place.
          <div
            className={styles.still}
            data-still
            data-on={picture !== null || undefined}
          >
            <CaptionBox
              rows={picture?.captionLine ? [picture.captionLine] : []}
            />
          </div>
        }
      />
    </Logos>
  );
}
