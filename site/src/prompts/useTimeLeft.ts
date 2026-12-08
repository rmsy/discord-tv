import type { Timestamp } from "@discord-tv/shared";
import { useEffect, useState } from "react";

const TICK_MS = 1000;

/**
 * How many milliseconds are left until `until`, never less than none.
 *
 * `now` is the page's clock and says how much is left whenever it changes.
 * It is taken to be right at the moment it changes. Between its changes the
 * time runs down here, once a second, measured against how long it has
 * really been, so a tab left in the background or a computer that slept is
 * right when the viewer comes back to it.
 */
export function useTimeLeft(until: Timestamp, now: Timestamp): number {
  const [run, setRun] = useState({ from: now, ahead: 0 });

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(
      () => setRun({ from: now, ahead: Date.now() - started }),
      TICK_MS,
    );
    return () => clearInterval(timer);
  }, [now]);

  // What was counted since an older `now` no longer applies.
  const ahead = run.from === now ? run.ahead : 0;
  return Math.max(until - now - ahead, 0);
}
