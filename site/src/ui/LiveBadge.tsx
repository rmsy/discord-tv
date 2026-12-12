import { cx } from "./cx";
import styles from "./LiveBadge.module.css";

export interface LiveBadgeProps {
  /** The picture is stopped and waits for the viewer, so it reads "Paused". */
  paused?: boolean;
  className?: string;
}

/** The outlined "Live" beside the channel that is playing. */
export function LiveBadge({ paused = false, className }: LiveBadgeProps) {
  return (
    <span className={cx(styles.badge, className)}>
      {paused ? "Paused" : "Live"}
    </span>
  );
}
