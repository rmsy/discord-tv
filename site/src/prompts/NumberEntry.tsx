import { useRef } from "react";
// The primitives also bring the tokens and the font.
import { useHeld, usePresence } from "../ui";
import styles from "./NumberEntry.module.css";

export interface NumberEntryProps {
  /**
   * The digits typed so far, with any period the viewer typed. Null when no
   * number is being entered.
   */
  digits: string | null;
}

/**
 * The channel number as the viewer types it. When entry ends, the last
 * digits stay while they fade.
 */
export function NumberEntry({ digits }: NumberEntryProps) {
  const ref = useRef<HTMLDivElement>(null);
  // No digits is no entry, however it is said.
  const typing = Boolean(digits);
  const { mounted, presenceProps } = usePresence(ref, typing);
  const shown = useHeld(digits, !typing);

  if (!mounted) return null;
  return (
    <div ref={ref} className={styles.entry} {...presenceProps}>
      <p className={styles.digits}>{shown}</p>
    </div>
  );
}
