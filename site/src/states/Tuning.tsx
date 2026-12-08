import type { ChannelNumber } from "@discord-tv/shared";
import { useLayoutEffect, useRef, useState } from "react";
import prompt from "../prompts/prompt.module.css";
import { cx, ProgressBar, useHeld } from "../ui";
import { HANDOFF, playHandoff } from "./motion";
import page from "./page.module.css";
import { useKeepFocus } from "./useKeepFocus";
import styles from "./Tuning.module.css";

export interface TuningProps {
  /**
   * The channel the page is waiting for. Null when it is not waiting. When
   * this turns null the text leaves: the picture is ready and `Handoff`
   * settles it in (D4), or the tune failed and another state says so.
   */
  tuning: {
    number: ChannelNumber;
    /** The station, such as "WCGO". Null for a channel the list does not have. */
    name: string | null;
    /** What is on. Null when the guide has nothing for the channel. */
    title: string | null;
  } | null;
}

/**
 * The whole page while a channel is tuned: black, with the channel number,
 * what is on and a sweeping bar (D4). When the wait ends it fades out over
 * the picture as that settles in, then leaves the page.
 */
export function Tuning({ tuning }: TuningProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Each part on its own: the page makes a new object every time it draws.
  const leaves = tuning === null;
  const number = useHeld(tuning?.number, leaves);
  const name = useHeld(tuning?.name, leaves);
  const title = useHeld(tuning?.title, leaves);
  const [gone, setGone] = useState(tuning === null);
  if (tuning !== null && gone) setGone(false);
  const leaving = leaves && !gone;
  // The screen covers the controls, so the keyboard cannot reach them.
  useKeepFocus(ref, !leaves);

  useLayoutEffect(() => {
    if (!leaving) return;
    const fading = ref.current && playHandoff(ref.current, HANDOFF.text);
    if (!fading) {
      setGone(true);
      return;
    }
    fading.addEventListener("finish", () => setGone(true));
    // A tab in the background may never finish the fade.
    const limit = setTimeout(() => setGone(true), HANDOFF.text.duration * 2);
    return () => {
      clearTimeout(limit);
      // Tuning again before it has gone brings it straight back.
      fading.cancel();
    };
  }, [leaving]);

  if (gone || number === undefined) return null;
  const what = [name, title].filter(Boolean).join(", ");

  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      className={cx(page.page, prompt.scrim, styles.tuning)}
      // The viewer can reach what is under it as soon as it starts to go.
      inert={leaving}
    >
      <p className={cx(page.wordmark, styles.wordmark)} aria-hidden>
        Discord TV
      </p>
      <div className={cx(prompt.column, styles.column)}>
        <p className={styles.number}>{number}</p>
        <p className={styles.line}>{what ? `Tuning ${what}` : "Tuning"}</p>
        <ProgressBar label="Tuning" className={styles.bar} />
        <p className={styles.wait}>This might take a few seconds.</p>
      </div>
    </div>
  );
}
