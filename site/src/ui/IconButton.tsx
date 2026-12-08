import type { ComponentProps } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import type { IconName } from "./iconPaths";
import styles from "./IconButton.module.css";

export interface IconButtonProps extends Omit<
  ComponentProps<"button">,
  "children" | "aria-label"
> {
  icon: IconName;
  /** The accessible name, such as "Mute". There is no visible label. */
  label: string;
  /** `lg` is the ringed 48px button of the phone's portrait layout. */
  size?: "md" | "lg";
  /** Fill the icon, as a favorite's star is. */
  filled?: boolean;
  /**
   * Underline the button while its menu is open. Pass `false` where two
   * controls open one menu and the other carries the underline.
   */
  mark?: boolean;
}

/**
 * A round button holding one icon. Pass `aria-expanded` when it opens a menu:
 * it is underlined while the menu is open, and says so with `data-marked`.
 */
export function IconButton({
  icon,
  label,
  size = "md",
  filled = false,
  mark = true,
  className,
  ...rest
}: IconButtonProps) {
  const expanded = rest["aria-expanded"];
  const open = expanded === true || expanded === "true";
  return (
    <button
      type="button"
      aria-label={label}
      className={cx(styles.button, size === "lg" && styles.lg, className)}
      {...rest}
      data-marked={(mark && open) || undefined}
    >
      <Icon name={icon} filled={filled} />
    </button>
  );
}
