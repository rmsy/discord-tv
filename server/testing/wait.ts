import { vi } from "vitest";
import { STATUS_POLL_MS } from "../device/poller";
import type { FakeClock } from "./fake-clock";

/** How long, in real time, either wait below gives what it waits for. */
const WAIT_MS = 10_000;

/**
 * Waits until `check` passes, as `vi.waitFor` does, but for `WAIT_MS`: on a
 * busy machine ffmpeg can use the 2 seconds it is given to stop.
 */
export const soon = <Result>(
  check: () => Result | Promise<Result>,
): Promise<Result> => vi.waitFor(check, { timeout: WAIT_MS });

/**
 * Moves the server's clock one reading of the device's status at a time
 * until `until` holds, for up to `WAIT_MS`, waiting after each move for the
 * reading it started to be over. One move is not always enough: the poller
 * reads again only once its last reading is over, and believes a tuner
 * taken at home the second time it sees it.
 *
 * @param clock The server's clock, waited on with `settled` after each move.
 * @param until A check that passes once it holds, and fails with its last
 * error if it never does; or a promise, such as the next event a stream
 * pushes, which it waits for and returns. A promise that does not come in
 * time is left as it is: a stream's `event()` that gave up still takes the
 * next event, so the test is over for that stream.
 * @param advance Moves `clock`: by default `clock.advance`, or a test's own
 * function that also sends the heartbeats on the way. It runs outside the
 * check, so that a request it makes is not retried.
 */
export async function pollerReadsUntil<Result>(
  clock: FakeClock,
  until: (() => Result | Promise<Result>) | Promise<Result>,
  advance: (ms: number) => unknown = (ms) => clock.advance(ms),
): Promise<Result> {
  if (typeof until !== "function") {
    let settled = false;
    const result = until.finally(() => (settled = true));
    // Handled here too, so that a promise that fails after a wait that
    // gave up, such as a stream closed once the test is over, is not left
    // unhandled.
    result.catch(() => {});
    await pollerReadsUntil(
      clock,
      () => {
        if (!settled) throw new Error("It did not come in time");
      },
      advance,
    );
    return result;
  }
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      return await until();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    await advance(STATUS_POLL_MS);
    await clock.settled();
  }
}
