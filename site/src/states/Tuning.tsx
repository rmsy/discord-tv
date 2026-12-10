import type { ChannelNumber } from "@discord-tv/shared";
import { useRef } from "react";
import prompt from "../prompts/prompt.module.css";
import { cx, Logo, ProgressBar, useHeld, usePresence } from "../ui";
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

/** The text's part of the handoff. Tuning again before it ends cancels it. */
const fadeOut = (element: HTMLElement) => playHandoff(element, HANDOFF.text);

/**
 * The whole page while a channel is tuned: black, with the channel's logo
 * and number, what is on and a sweeping bar (D4). When the wait ends it
 * fades out over the picture as that settles in, then leaves the page.
 */
export function Tuning({ tuning }: TuningProps) {
  const ref = useRef<HTMLDivElement>(null);
  const open = tuning !== null;
  const { mounted, leaving, presenceProps } = usePresence(ref, open, {
    leave: fadeOut,
  });
  // Each part on its own: the page makes a new object every time it draws.
  const number = useHeld(tuning?.number, !open);
  const name = useHeld(tuning?.name, !open);
  const title = useHeld(tuning?.title, !open);
  // The screen covers the controls, so the keyboard cannot reach them.
  useKeepFocus(ref, open);

  if (!mounted || number === undefined) return null;
  const what = [name, title].filter(Boolean).join(", ");

  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      className={cx(page.page, prompt.scrim, styles.tuning)}
      {...presenceProps}
      // The viewer can reach what is under it as soon as it starts to go.
      inert={leaving}
    >
      <p className={page.wordmark} aria-hidden>
        Discord TV
      </p>
      <div className={cx(prompt.column, styles.column)}>
        {/* Only when there is one: the line under the number says the name. */}
        <Logo
          channel={number}
          name={name ?? null}
          size="xl"
          named
          standIn={false}
        />
        <p className={styles.number}>{number}</p>
        <p className={styles.line}>{what ? `Tuning ${what}` : "Tuning"}</p>
        <ProgressBar label="Tuning" className={styles.bar} />
        <p className={styles.wait}>This might take a few seconds.</p>
      </div>
    </div>
  );
}
