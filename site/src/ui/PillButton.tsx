import type { ComponentProps } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import type { IconName } from "./iconPaths";
import styles from "./PillButton.module.css";

export interface PillButtonProps extends ComponentProps<"button"> {
  /**
   * `solid` is the white pill: the one primary action on a screen.
   * `outline` is every other action.
   */
  variant: "solid" | "outline";
  /** `sm` sits in the chrome, `md` under a prompt, `lg` in a phone sheet. */
  size?: "sm" | "md" | "lg";
  /** An icon before the label. */
  icon?: IconName;
  /** Take the full width of the container. */
  stretch?: boolean;
}

export function PillButton({
  variant,
  size = "md",
  icon,
  stretch = false,
  className,
  children,
  ...rest
}: PillButtonProps) {
  return (
    <button
      type="button"
      className={cx(
        styles.pill,
        styles[variant],
        styles[size],
        stretch && styles.stretch,
        className,
      )}
      {...rest}
    >
      {icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}
