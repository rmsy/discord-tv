import { useCallback, useContext, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
// The font and the tokens the captions are drawn with.
import "../ui";
import { CaptionLayer } from "./captionLayer";
import type { VideoEngine } from "./engine";
import styles from "./Picture.module.css";

export interface PictureProps {
  engine: VideoEngine;
}

/**
 * What goes in `PlayerScreen`'s `video` slot: the engine's video element and
 * the captions over it. It fills the box it is put in.
 *
 * The video element is the engine's own and is only placed here. When a
 * change of layout draws this somewhere else on the page, the same element
 * moves there and the picture keeps playing.
 */
export function Picture({ engine }: PictureProps) {
  const { rows } = useSyncExternalStore(
    engine.captions.subscribe,
    engine.captions.get,
  );
  const place = useCallback(
    (box: HTMLDivElement | null) => {
      box?.append(engine.video);
    },
    [engine],
  );

  return (
    <div className={styles.picture}>
      {/* React puts nothing in here, so the video is safe from it. */}
      <div className={styles.video} ref={place} />
      <CaptionBox rows={rows} />
    </div>
  );
}

/**
 * The captions as the design draws them: centred rows on one dark box near
 * the bottom of the nearest box that is a size container, or of the
 * screen's `CaptionLayer` when it has one. Nothing when there are no rows.
 */
export function CaptionBox({ rows }: { rows: readonly string[] }) {
  const layer = useContext(CaptionLayer);
  if (rows.length === 0) return null;
  const box = (
    <p className={styles.captions}>
      {rows.map((row, index) => (
        <span className={styles.row} key={index}>
          {row}
        </span>
      ))}
    </p>
  );
  return layer ? createPortal(box, layer) : box;
}
