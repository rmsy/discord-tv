import type { Timestamp } from "@discord-tv/shared";
import type { Clock } from "../runtime";

type Task = Parameters<Clock["setTimeout"]>[0];

interface Timer {
  at: Timestamp;
  task: Task;
}

/**
 * A clock that moves only when a test moves it. It starts at the real time
 * unless told otherwise, so that times written by ffmpeg and by the fake
 * device, which follow the real clock, still make sense beside it.
 *
 *     const clock = new FakeClock();
 *     clock.advance(2 * 60 * 60 * 1000); // two hours pass at once
 *     await clock.settled(); // and what came due on the way is over
 */
export class FakeClock implements Clock {
  #now: Timestamp;
  #timers = new Set<Timer>();
  /** What the tasks that ran started and have not finished. */
  #running = new Set<Promise<void>>();

  constructor(startAt: Timestamp = Date.now()) {
    this.#now = startAt;
  }

  now = (): Timestamp => this.#now;

  setTimeout = (task: Task, delayMs: number): (() => void) => {
    const timer = { at: this.#now + Math.max(0, delayMs), task };
    this.#timers.add(timer);
    return () => this.#timers.delete(timer);
  };

  /** How many tasks are still waiting for their moment. */
  get pending(): number {
    return this.#timers.size;
  }

  /**
   * Moves time forward, running every task that comes due on the way, each
   * at its own moment and in order. A task set by one that ran is run too,
   * if it falls inside the same stretch. Tasks run one after the other and
   * are not waited for: what one starts and does not finish, such as a
   * request to the fake device, is still on its way when this returns.
   * Wait for it with `settled`.
   */
  advance(ms: number): void {
    const until = this.#now + ms;
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.#timers) {
        // The first one set wins a tie, as with real timers.
        if (timer.at <= until && (!next || timer.at < next.at)) next = timer;
      }
      if (!next) break;
      this.#timers.delete(next);
      this.#now = next.at;
      this.#keep(next.task());
    }
    this.#now = until;
  }

  /**
   * Waits until the work every task that ran has started is over, including
   * the work of a task it led to: a task that ran during the wait, or one
   * that is still waiting for it. A task that rejects rejects this too, as
   * it would be an unhandled rejection with real timers.
   *
   *     clock.advance(LINEUP_REFRESH_MS);
   *     await clock.settled(); // the lineup has been read again
   */
  async settled(): Promise<void> {
    let failure: { reason: unknown } | undefined;
    while (this.#running.size > 0) {
      for (const result of await Promise.allSettled(this.#running)) {
        if (result.status === "rejected") failure ??= result;
      }
    }
    if (failure) throw failure.reason;
  }

  #keep(work: void | Promise<void>): void {
    if (work === undefined) return;
    const running = Promise.resolve(work).finally(() =>
      this.#running.delete(running),
    );
    this.#running.add(running);
  }
}
