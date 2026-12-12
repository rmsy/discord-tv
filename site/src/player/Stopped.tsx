import { PlayButton, type PlayButtonProps } from "../ui";
import type { Panel } from "./PlayerScreen";
import styles from "./Stopped.module.css";

export interface StoppedProps {
  size?: PlayButtonProps["size"];
  /**
   * What is open, where the picture fills the screen and a panel lies over
   * it. Under the drawer or the guide the button would show through, so
   * nothing is drawn until the panel has gone. Left out, nothing lies over
   * the picture, as on a phone held upright.
   */
  over?: Panel | null;
  onPlay: () => void;
}

/**
 * What lies over a picture that is stopped and waits for the viewer: a
 * dimming, and the button that starts it. It fills the box it is put in.
 */
export function Stopped({ size, over = null, onPlay }: StoppedProps) {
  if (over === "drawer" || over === "guide") return null;
  return (
    <div className={styles.stopped}>
      <PlayButton size={size} onClick={onPlay} />
    </div>
  );
}
