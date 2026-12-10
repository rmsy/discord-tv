import type { ChannelNumber } from "@discord-tv/shared";
import { use, useState } from "react";
import { cx } from "./cx";
import styles from "./Logo.module.css";
import { Logos, type LogoFinder } from "./logos";

export interface LogoProps {
  channel: ChannelNumber;
  /** The station, such as "WDTV". Null for a channel the list does not have. */
  name: string | null;
  /**
   * The box, always 4:3 like every logo: `sm` 40 by 30 in the now playing
   * line, `md` 48 by 36 in the phone's lists, `lg` 56 by 42 in the drawer
   * and the guide, `xl` 96 by 72 on the tuning screen.
   */
  size: "sm" | "md" | "lg" | "xl";
  /**
   * What is around it already says the station's name, so the image says
   * nothing more to a screen reader.
   */
  named?: boolean;
  /**
   * Without a logo, the name stands in its place, so the rows of a list
   * stay lined up. Off, nothing is drawn for a channel with no logo, and a
   * logo that cannot be loaded leaves its box empty.
   */
  standIn?: boolean;
}

/**
 * A channel's logo, straight on black with nothing behind it (D33). A dark
 * one is drawn white. Without one, or when it cannot be loaded, the name
 * stands in its place in small capitals. The box keeps its size while the
 * image loads, so nothing moves.
 *
 * Where each channel's image is comes from `Logos`.
 */
export function Logo({
  channel,
  name,
  size,
  named = false,
  standIn = true,
}: LogoProps) {
  const find = use(Logos);
  const image = find(channel);
  // The address that would not load, and the list it came from. Another
  // address, or the same one in a later list of channels, is tried afresh.
  const [failed, setFailed] = useState<{ src: string; find: LogoFinder }>();
  const showing =
    image && (image.src !== failed?.src || find !== failed.find) ? image : null;

  // A box already drawn stays when its image fails, so nothing moves.
  if (!image && !standIn) return null;
  return (
    // `data-logo` lets a test outside `ui/` find the box, and its size.
    <span className={cx(styles.logo, styles[size])} data-logo={size}>
      {showing ? (
        <img
          src={showing.src}
          alt={named ? "" : (name ?? "")}
          className={cx(styles.image, showing.dark && styles.dark)}
          data-dark={showing.dark || undefined}
          // The drawer lists every channel; most are out of view.
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed({ src: showing.src, find })}
        />
      ) : (
        standIn &&
        name !== null && (
          <span className={styles.name} aria-hidden={named || undefined}>
            {name}
          </span>
        )
      )}
    </span>
  );
}
