// Stub left by ticket 9. Ticket 25 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { ChannelNumber } from "@discord-tv/shared";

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

/** The whole page while a channel is tuned. */
export function Tuning({ tuning }: TuningProps) {
  if (!tuning) return null;
  return (
    <p data-stub>
      Tuning (ticket 25): {tuning.number} {tuning.name}, {tuning.title}
    </p>
  );
}
