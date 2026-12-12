import type { ComponentProps } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import styles from "./PlayButton.module.css";

export interface PlayButtonProps extends Omit<
  ComponentProps<"button">,
  "children" | "aria-label"
> {
  /** `lg` is larger where the window has the room: a desktop's picture. */
  size?: "md" | "lg";
}

/**
 * The white triangle in the middle of a stopped picture: the way to start it
 * again. Not on the canvas (issue 383).
 */
export function PlayButton({
  size = "md",
  className,
  ...rest
}: PlayButtonProps) {
  return (
    <button
      type="button"
      aria-label="Play"
      className={cx(styles.button, size === "lg" && styles.lg, className)}
      {...rest}
    >
      <Icon name="play" filled />
    </button>
  );
}
