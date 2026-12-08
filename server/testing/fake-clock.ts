import type { Timestamp } from "@discord-tv/shared";
import type { Clock } from "../runtime";

interface Timer {
  at: Timestamp;
  task: () => void;
}

/**
 * A clock that moves only when a test moves it. It starts at the real time
 * unless told otherwise, so that times written by ffmpeg and by the fake
 * device, which follow the real clock, still make sense beside it.
 *
 *     const clock = new FakeClock();
 *     clock.advance(2 * 60 * 60 * 1000); // two hours pass at once
 */
export class FakeClock implements Clock {
  #now: Timestamp;
  #timers = new Set<Timer>();

  constructor(startAt: Timestamp = Date.now()) {
    this.#now = startAt;
  }

  now = (): Timestamp => this.#now;

  setTimeout = (task: () => void, delayMs: number): (() => void) => {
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
   * are not waited for: for what a task starts and does not finish, such as
   * a request to the fake device, use `vi.waitFor`.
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
      next.task();
    }
    this.#now = until;
  }
}
