import { cx } from "./cx";
import styles from "./LiveBadge.module.css";

/** The outlined "Live" beside the channel that is playing. */
export function LiveBadge({ className }: { className?: string }) {
  return <span className={cx(styles.badge, className)}>Live</span>;
}
