import type { Ref } from "react";
import styles from "./Picture.module.css";

export interface PictureProps {
  /** The engine's `attach`. */
  videoRef: Ref<HTMLVideoElement>;
  /** The caption on screen now, from the engine's state. */
  captionLine: string | null;
}

/**
 * The picture and the caption over it: what a page puts in `PlayerScreen`'s
 * video slot. It fills the box it is given. The caption is one centred line
 * on a 75% black box, as Player-idle draws it.
 */
export function Picture({ videoRef, captionLine }: PictureProps) {
  return (
    <div className={styles.picture}>
      <video ref={videoRef} className={styles.video} playsInline />
      {captionLine !== null && (
        <p className={styles.caption}>
          <span className={styles.line}>{captionLine}</span>
        </p>
      )}
    </div>
  );
}
