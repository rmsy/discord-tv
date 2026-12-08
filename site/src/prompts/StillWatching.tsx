import type { StillWatching as Asking, Timestamp } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";
import { PillButton, ProgressBar, Scrim } from "../ui";
import prompt from "./prompt.module.css";
import styles from "./StillWatching.module.css";
import { useLast } from "./useLast";
import { useTimeLeft } from "./useTimeLeft";

export interface StillWatchingProps {
  /**
   * When the viewer was asked and when the stream stops if nobody answers.
   * Null while the prompt is not showing.
   */
  asking: Asking | null;
  /** The clock those two moments are read against. */
  now: Timestamp;
  actions: Pick<PlayerActions, "keepWatching" | "stop">;
}

const HEADING = "Still watching?";

/**
 * "Still watching?", with the time left before the stream stops. It has to
 * be answered, so Esc does not close it. What happens when the time runs out
 * is the page's to decide.
 */
export function StillWatching({ asking, now, actions }: StillWatchingProps) {
  const shown = useLast(asking);
  return (
    <Scrim
      open={asking !== null}
      label={HEADING}
      className={`${prompt.scrim} ${prompt.asked}`}
    >
      {shown && <Countdown asking={shown} now={now} actions={actions} />}
    </Scrim>
  );
}

/** Drawn only while the prompt is in the page, so it only counts then. */
function Countdown({
  asking,
  now,
  actions,
}: StillWatchingProps & { asking: Asking }) {
  const left = useTimeLeft(asking.stopsAt, now);
  // Rounded up, so it says 0 only when the time is up. The tenth of a second
  // is for a tick that lands a moment late: it still moves the number on.
  const seconds = Math.ceil((left - 100) / 1000);

  return (
    <div className={prompt.column}>
      <h2 className={prompt.heading}>{HEADING}</h2>
      <p className={prompt.body}>
        The stream will stop in {seconds} {seconds === 1 ? "second" : "seconds"}
        .
      </p>
      <ProgressBar
        label="Time left"
        value={left / (asking.stopsAt - asking.asksAt)}
        className={styles.countdown}
      />
      <div className={prompt.actions}>
        <PillButton
          variant="solid"
          onClick={() => actions.keepWatching()}
          data-autofocus
        >
          Keep watching
        </PillButton>
        <PillButton variant="outline" onClick={() => actions.stop()}>
          Stop
        </PillButton>
      </div>
    </div>
  );
}
