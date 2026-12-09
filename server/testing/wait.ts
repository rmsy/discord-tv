import { setTimeout as sleep } from "node:timers/promises";
import { vi } from "vitest";
import { STATUS_POLL_MS } from "../device/poller";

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
 * until `until` holds, for up to `WAIT_MS`. One move is not always enough:
 * the poller reads again only once its last reading is over, and believes
 * a tuner taken at home the second time it sees it.
 *
 * @param advance Moves the server's clock, such as `server.clock.advance`,
 * or a test's own function that also sends the heartbeats on the way. It
 * runs outside the check, so that a request it makes is not retried.
 * @param until A check that passes once it holds, and fails with its last
 * error if it never does; or a promise, such as the next event a stream
 * pushes, which it waits for and returns. A promise that does not come in
 * time is left as it is: a stream's `event()` that gave up still takes the
 * next event, so the test is over for that stream.
 */
export async function pollerReadsUntil<Result>(
  advance: (ms: number) => unknown,
  until: (() => Result | Promise<Result>) | Promise<Result>,
): Promise<Result> {
  if (typeof until !== "function") {
    let settled = false;
    const result = until.finally(() => (settled = true));
    // Handled here too, so that a promise that fails after a wait that
    // gave up, such as a stream closed once the test is over, is not left
    // unhandled.
    result.catch(() => {});
    await pollerReadsUntil(advance, () => {
      if (!settled) throw new Error("It did not come in time");
    });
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
    // Lets the reading the move started reach the fake device and back.
    await sleep(10);
  }
}
