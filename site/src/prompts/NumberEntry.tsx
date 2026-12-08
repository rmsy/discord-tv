import { useEffect, useState } from "react";
// For the tokens and the font, which the primitives bring with them.
import "../ui";
import styles from "./NumberEntry.module.css";

export interface NumberEntryProps {
  /**
   * The digits typed so far, with any period the viewer typed. Null when no
   * number is being entered.
   */
  digits: string | null;
}

/** How long to wait for a fade that never reports its end. */
const LEAVE_LIMIT_MS = 400;

/**
 * The channel number as the viewer types it. When entry ends, the last
 * digits stay while they fade.
 */
export function NumberEntry({ digits }: NumberEntryProps) {
  // No digits is no entry, however it is said.
  const typed = digits || null;
  const [shown, setShown] = useState(typed);
  if (typed !== null && typed !== shown) setShown(typed);
  const leaving = typed === null && shown !== null;

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setShown(null), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  if (shown === null) return null;
  return (
    <div
      className={styles.entry}
      data-leaving={leaving || undefined}
      onTransitionEnd={() => {
        if (leaving) setShown(null);
      }}
    >
      <p className={styles.digits}>{shown}</p>
    </div>
  );
}
