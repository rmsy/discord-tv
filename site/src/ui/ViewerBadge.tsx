import type { ComponentProps } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import styles from "./ViewerBadge.module.css";

export interface ViewerBadgeProps extends Pick<
  ComponentProps<"button">,
  "onClick" | "aria-expanded" | "aria-haspopup" | "aria-controls" | "className"
> {
  /** How many are watching. */
  count: number;
  /** Show only the number. A screen reader still hears "3 watching". */
  compact?: boolean;
  /** A few words after the count, as in "3, you are here". */
  note?: string;
}

/**
 * The people icon and a count, in the colour of the text around it. With
 * `onClick` it is a button, as in the top bar. Without, it is plain text.
 */
export function ViewerBadge({
  count,
  compact = false,
  note,
  className,
  onClick,
  ...opens
}: ViewerBadgeProps) {
  const content = (
    <>
      <Icon name="people" size={onClick ? 16 : 14} />
      {compact ? (
        // Laid out as a row, which drops the space left after the number when
        // the word is not shown. A screen reader still gets both.
        <span className={styles.compact}>
          {count} <span className={styles.unseen}>watching</span>
          {note && `, ${note}`}
        </span>
      ) : (
        <span>
          {count} watching{note && `, ${note}`}
        </span>
      )}
    </>
  );

  return onClick ? (
    <button
      type="button"
      className={cx(styles.badge, styles.button, className)}
      onClick={onClick}
      {...opens}
    >
      {content}
    </button>
  ) : (
    <span className={cx(styles.badge, className)}>{content}</span>
  );
}
