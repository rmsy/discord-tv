import { cx } from "./cx";
import styles from "./ProgressBar.module.css";

export interface ProgressBarProps {
  /** The accessible name, such as "Programme progress". */
  label: string;
  /**
   * How far along, from 0 to 1. Leave it out while there is no telling how
   * long the wait is: the bar then sweeps from side to side.
   */
  value?: number;
  className?: string;
}

/**
 * A hairline with a heavier line growing along it. It is as wide as its
 * container: in a row beside other things, the screen says how it grows.
 */
export function ProgressBar({ label, value, className }: ProgressBarProps) {
  const percent =
    value === undefined
      ? undefined
      : // `|| 0` so that a value that is not a number shows as nothing done.
        Math.round(Math.min(Math.max(value || 0, 0), 1) * 100);

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cx(styles.bar, className)}
    >
      <div
        className={cx(styles.fill, percent === undefined && styles.sweep)}
        style={percent === undefined ? undefined : { width: `${percent}%` }}
      />
    </div>
  );
}
