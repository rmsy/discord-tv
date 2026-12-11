import type {
  HeartbeatResponse,
  SessionId,
  StillWatching,
  Timestamp,
} from "@discord-tv/shared";
import type { HomeServerClient } from "./client";
import type { Failure } from "./outcome";

/** What counts as interaction (T6): a key, a click or tap, or the pointer moving. */
const INTERACTIONS = ["keydown", "pointerdown", "pointermove"] as const;

/**
 * Heartbeats in a row that told the page nothing, after which a page that
 * has not learned when the session stops is in the dark (`inTheDark`). It
 * may be a page that cannot read the server's answers, and asking again
 * each time the server stops it for idle would keep a tuner for good. Five
 * minutes at the server's 10 second interval: longer than a restart of the
 * server or a dropped connection usually lasts, and far shorter than the
 * 2 hour idle time.
 */
export const UNREAD_LIMIT = 30;

/**
 * Calls `listener` at each interaction that counts (T6), until `signal`
 * aborts. While "Still watching?" is showing, which is from `asksAt()` on
 * this browser's clock, none does: only "Keep watching" counts then.
 */
export function onInteraction(
  listener: () => void,
  asksAt: () => Timestamp,
  signal: AbortSignal,
) {
  const counted = () => {
    if (Date.now() < asksAt()) listener();
  };
  for (const type of INTERACTIONS) {
    window.addEventListener(type, counted, {
      capture: true,
      passive: true,
      signal,
    });
  }
}

export interface HeartbeatOptions {
  client: Pick<HomeServerClient, "heartbeat">;
  /** `sessionId` from the watch answer. */
  sessionId: SessionId;
  /** `heartbeatIntervalMs` from the watch answer. */
  intervalMs: number;
  /**
   * A heartbeat was answered. The moments in the answer are on the server's
   * clock. `sentAt` and `receivedAt` are this browser's clock when the
   * heartbeat left and when its answer arrived, and the server read
   * `answer.serverTime` between the two.
   *
   * `stillWatching` is the two moments of "Still watching?" on this
   * browser's clock, the ones the heartbeat itself goes by, when this answer
   * moves them. It is null when they stand as last handed on: the server
   * sent the same two again, or the heartbeat left before `keepWatching()`
   * and its answer is out of date.
   */
  onAnswer: (
    answer: HeartbeatResponse,
    clock: { sentAt: Timestamp; receivedAt: Timestamp },
    stillWatching: StillWatching | null,
  ) => void;
  /**
   * The server no longer has the session, and the heartbeat has stopped.
   * "idle": nobody answered "Still watching?", so the page stays stopped.
   * Also when the page cannot rule that out (`inTheDark`).
   * "lost": heartbeats were missed or the server restarted, so the page asks
   * to watch again.
   */
  onSessionEnded: (why: "idle" | "lost") => void;
  /**
   * A heartbeat failed any other way: private, offline, or another refusal.
   * The heartbeat carries on, so it recovers when the server is back.
   */
  onFailure?: (failure: Failure) => void;
}

export interface Heartbeat {
  /**
   * "Keep watching": sends a heartbeat at once that reports interaction. Its
   * answer moves both "Still watching?" moments forward, and is handed on
   * even if the server sends the same two again.
   */
  keepWatching(): void;
  /**
   * True when the viewer has interacted since the last heartbeat the server
   * answered, so the server may not have heard of it. A heartbeat called off
   * in flight counts as unheard. It is still true after `stop()`, for
   * whatever starts next to report.
   */
  unreported(): boolean;
  /**
   * True when the page cannot tell when the server stops the session for
   * idle: it has not learned `stopsAt`, not since "Keep watching" either,
   * and the last `UNREAD_LIMIT` heartbeats told it nothing. A session that
   * ends then may have stopped for idle, so it is not asked for again.
   */
  inTheDark(): boolean;
  /** Call when the channel closes. No handler is called after this. */
  stop(): void;
}

/**
 * Runs the heartbeat for as long as a channel is open, and reports
 * interaction as the contract's idle rule defines it (T6, D9):
 *
 * - a heartbeat goes out every `intervalMs`;
 * - `interacted` is true when the viewer has pressed a key, clicked, tapped
 *   or moved the pointer since the last heartbeat the server answered;
 * - while "Still watching?" is showing, which is from `asksAt` on the
 *   server's clock, only `keepWatching()` counts.
 */
export function startHeartbeat({
  client,
  sessionId,
  intervalMs,
  onAnswer,
  onSessionEnded,
  onFailure,
}: HeartbeatOptions): Heartbeat {
  const stopping = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  /** `keepWatching()` was pressed while a heartbeat was in flight. */
  let sendAgain = false;
  let interacted = false;
  /** What the heartbeat in flight reports, until it is answered. */
  let reporting = false;
  /**
   * The two moments as the server last sent them, until `keepWatching()`.
   * While the server sends the same two, the first reading of them stands,
   * so the prompt cannot waver once it is up.
   */
  let heard: StillWatching | null = null;
  // Those two moments, moved onto this browser's clock.
  let asksAt = Infinity;
  let stopsAt = Infinity;
  /** Heartbeats in a row since the last answer read, that failed. */
  let unread = 0;

  /**
   * Takes the moments in an answer, unless they are the ones already taken.
   * Placed from when the heartbeat left, which is never after the server
   * read its clock. So both come out a little early and never late, and a
   * session that stopped is never taken for lost.
   */
  function place(
    { serverTime, stillWatching }: HeartbeatResponse,
    sentAt: Timestamp,
  ): StillWatching | null {
    if (
      heard?.asksAt === stillWatching.asksAt &&
      heard.stopsAt === stillWatching.stopsAt
    ) {
      return null;
    }
    heard = stillWatching;
    const ahead = sentAt - serverTime;
    asksAt = stillWatching.asksAt + ahead;
    stopsAt = stillWatching.stopsAt + ahead;
    return { asksAt, stopsAt };
  }

  async function send() {
    inFlight = true;
    const sentAt = Date.now();
    // Cleared now, so interaction during the flight counts toward the next.
    const carried = interacted;
    interacted = false;
    reporting = carried;

    const outcome = await client.heartbeat(
      { sessionId, interacted: carried },
      { signal: stopping.signal },
    );
    if (stopping.signal.aborted) return;
    reporting = false;
    // The server never heard it, so it is still to report.
    if (!outcome.ok) interacted ||= carried;

    try {
      if (outcome.ok) {
        unread = 0;
        const receivedAt = Date.now();
        // If `keepWatching()` was pressed while this heartbeat was out, its
        // answer still has the moments the viewer just answered.
        const moments = sendAgain ? null : place(outcome.value, sentAt);
        onAnswer(outcome.value, { sentAt, receivedAt }, moments);
      } else if (
        outcome.failure.kind === "refused" &&
        outcome.failure.error.error === "unknown_session"
      ) {
        stop();
        onSessionEnded(endedBy());
      } else {
        unread += 1;
        onFailure?.(outcome.failure);
      }
    } catch (error) {
      // A handler threw. It is reported as any uncaught error is, and the
      // heartbeat carries on.
      reportError(error);
    }
    // Still in flight until here, so a handler that calls `keepWatching()`
    // sets `sendAgain`. A handler may also have stopped the heartbeat.
    inFlight = false;
    if (stopping.signal.aborted) return;

    if (sendAgain) {
      sendAgain = false;
      void send();
    } else {
      // Never longer than the interval, even if the clock was set back.
      const wait = intervalMs - (Date.now() - sentAt);
      timer = setTimeout(
        () => void send(),
        Math.min(intervalMs, Math.max(0, wait)),
      );
    }
  }

  const inTheDark = () => stopsAt === Infinity && unread >= UNREAD_LIMIT;

  /** Idle after `stopsAt`, or in the dark. Otherwise lost. */
  function endedBy(): "idle" | "lost" {
    return Date.now() >= stopsAt || inTheDark() ? "idle" : "lost";
  }

  function stop() {
    // Also ends the heartbeat in flight and takes the listeners off.
    stopping.abort();
    clearTimeout(timer);
  }

  onInteraction(
    () => (interacted = true),
    () => asksAt,
    stopping.signal,
  );
  timer = setTimeout(() => void send(), intervalMs);

  return {
    keepWatching() {
      if (stopping.signal.aborted) return;
      interacted = true;
      // Answered: the viewer is watching until the next answer says when
      // to ask again.
      heard = null;
      asksAt = stopsAt = Infinity;
      // What went unread before counts no more: the moments it would have
      // brought are the ones the viewer just answered.
      unread = 0;
      clearTimeout(timer);
      if (inFlight) sendAgain = true;
      else void send();
    },
    unreported: () => interacted || reporting,
    inTheDark,
    stop,
  };
}
