// Stub left by ticket 9. Ticket 24 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { StillWatching as Asking, Timestamp } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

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

/** "Still watching?", with the time left before the stream stops. */
export function StillWatching({ asking, now }: StillWatchingProps) {
  if (!asking) return null;
  return (
    <p data-stub>
      Still watching prompt (ticket 24): stops in{" "}
      {Math.round((asking.stopsAt - now) / 1000)} seconds
    </p>
  );
}
