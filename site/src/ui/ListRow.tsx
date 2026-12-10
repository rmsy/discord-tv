import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import styles from "./ListRow.module.css";

export interface ListRowProps extends Omit<
  ComponentProps<"button">,
  "title" | "children"
> {
  /**
   * `lg` is a drawer row, `md` a phone or prompt row, `sm` a menu row, `xl` a
   * phone guide row. `option` is one choice in a menu, with no rule above it.
   */
  size?: "option" | "sm" | "md" | "lg" | "xl";
  /** What the row starts with, usually the channel number. */
  lead?: ReactNode;
  /**
   * The channel's logo, after the lead, and only with one. The lead keeps
   * the width the row's size gives it, so logos line up down a list.
   */
  logo?: ReactNode;
  title: ReactNode;
  /** A quieter second line. */
  sub?: ReactNode;
  /** At the end of the row and part of it: a count, a few words. */
  meta?: ReactNode;
  /**
   * A control of its own beside the row, such as a favorite star. It is not
   * inside the row's button, because a button cannot hold another.
   */
  trailing?: ReactNode;
  /** The channel being watched: a heavy rule above and medium type. */
  current?: boolean;
  /**
   * For a row that is one of several choices. Whether this is the one in
   * use: it gets a check, and the others keep the space for one.
   */
  selected?: boolean;
  /** Quieter, for a channel that cannot be tuned right now. Still a button. */
  dimmed?: boolean;
  /**
   * A title too long for the row runs onto further lines, and the row grows
   * to hold them, in place of being cut short with an ellipsis.
   */
  wrap?: boolean;
}

/** Whether there is anything to render, so `condition && <Thing />` works. */
const shown = (node: ReactNode) => node != null && node !== false;

/**
 * A row in a list of channels or choices. The whole row is one button, and
 * anything else a button takes, such as `ref` or `data-autofocus`, goes to it.
 */
export function ListRow({
  size = "lg",
  lead,
  logo,
  title,
  sub,
  meta,
  trailing,
  current = false,
  selected,
  dimmed = false,
  wrap = false,
  className,
  ...rest
}: ListRowProps) {
  const hasLogo = shown(logo);
  return (
    <div
      className={cx(
        styles.row,
        styles[size],
        current && styles.current,
        selected && styles.selected,
        dimmed && styles.dimmed,
        className,
      )}
    >
      <button
        type="button"
        className={styles.main}
        aria-current={current || undefined}
        aria-pressed={selected}
        {...rest}
      >
        {selected !== undefined && (
          <span className={styles.check}>
            {selected && <Icon name="check" size={18} />}
          </span>
        )}
        {shown(lead) && (
          <span className={cx(styles.lead, hasLogo && styles.withLogo)}>
            {lead}
            {hasLogo && <> {logo}</>}
          </span>
        )}
        {/* The lone spaces take no room. They keep the parts apart as words
            when the row is read out as the button's name. */}{" "}
        <span className={styles.text}>
          <span className={styles.title} data-wrap={wrap || undefined}>
            {title}
          </span>{" "}
          {shown(sub) && <span className={styles.sub}>{sub}</span>}
        </span>{" "}
        {shown(meta) && <span className={styles.meta}>{meta}</span>}
      </button>
      {trailing}
    </div>
  );
}
