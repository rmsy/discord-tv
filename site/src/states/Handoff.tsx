import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./Handoff.module.css";
import { HANDOFF, playHandoff } from "./motion";

export interface HandoffProps {
  /**
   * True while the page waits for a channel. When it turns false the
   * picture is ready and settles in, unless the tune failed.
   */
  tuning: boolean;
  /** True while a channel that could not be watched is being shown. */
  failed: boolean;
  /** The picture. */
  children: ReactNode;
}

/**
 * Wraps the picture so that it can settle in when a channel is ready (D4).
 * It fills the box it is in and gives its child the same room.
 *
 * While the page waits the picture is hidden, so the tuning screen is all
 * there is. When the wait ends with a picture it settles in. When it ends
 * because the tune failed, the picture that was there before simply comes
 * back, under the prompt that says so.
 */
export function Handoff({ tuning, failed, children }: HandoffProps) {
  const ref = useRef<HTMLDivElement>(null);
  const waited = useRef(tuning);

  // Before the browser paints, so the hidden picture never shows unsettled.
  useLayoutEffect(() => {
    const ready = waited.current && !tuning && !failed;
    waited.current = tuning;
    if (!ready || !ref.current) return;
    const settling = playHandoff(ref.current, HANDOFF.picture);
    return () => settling?.cancel();
  }, [tuning, failed]);

  return (
    <div className={styles.frame}>
      <div
        ref={ref}
        className={styles.picture}
        data-waiting={tuning || undefined}
      >
        {children}
      </div>
    </div>
  );
}
