import {
  pushedEventSchema,
  type Availability,
  type ViewerCounts,
} from "@discord-tv/shared";
import type { z } from "zod";

/** The part of the browser's `EventSource` this file uses. */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}
export type EventSourceConstructor = new (url: string) => EventSourceLike;

/** `EventSource.CLOSED`: the browser has given up and will not try again. */
const CLOSED = 2;

export interface EventStreamHandlers {
  /** How many pages are watching each channel, whenever it changes. */
  onViewers: (viewers: ViewerCounts) => void;
  /** Which channels can be watched, whenever it changes. */
  onAvailability: (availability: Availability) => void;
  /**
   * The stream opened (true) or dropped (false). It says nothing about why:
   * an event stream cannot tell a refused passcode from a server that is
   * down, so ask `channels()` to find out.
   */
  onConnection?: (connected: boolean) => void;
}

/** The wait before the first new attempt. It doubles after each failure. */
const FIRST_RETRY_MS = 1_000;
/** The longest wait between attempts. */
const LONGEST_RETRY_MS = 30_000;

export interface EventStream {
  /** Ends the stream for good. No handler is called after this. */
  close(): void;
}

/**
 * Opens the home server's event stream and keeps it open (D23). A browser
 * reconnects by itself after a dropped connection, but gives up for good when
 * the answer is not an event stream, which is what a restarting server or a
 * proxy with nothing behind it sends. Those are retried here, a little
 * slower each time. Every connection starts with a snapshot, so nothing is
 * missed across a gap.
 */
export function openEventStream(
  url: string,
  handlers: EventStreamHandlers,
  EventSourceImpl: EventSourceConstructor = EventSource,
): EventStream {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_RETRY_MS;
  let connected = false;
  let closed = false;

  function setConnected(now: boolean) {
    if (connected === now) return;
    connected = now;
    handlers.onConnection?.(now);
  }

  function connect() {
    const opened = new EventSourceImpl(url);
    opened.onopen = () => {
      wait = FIRST_RETRY_MS;
      setConnected(true);
    };
    opened.onmessage = ({ data }) => {
      const { viewers, availability } = readEvent(data);
      if (viewers) handlers.onViewers(viewers);
      // A handler may have closed the stream.
      if (availability && !closed) handlers.onAvailability(availability);
    };
    opened.onerror = () => {
      // Read first: a handler that closes the stream also changes the state.
      const gaveUp = opened.readyState === CLOSED;
      setConnected(false);
      // In any other state the browser is already trying again.
      if (!gaveUp || closed) return;
      timer = setTimeout(() => (source = connect()), wait);
      wait = Math.min(wait * 2, LONGEST_RETRY_MS);
    };
    return opened;
  }

  let source = connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      source.onopen = source.onmessage = source.onerror = null;
      source.close();
    },
  };
}

/** Each type of event in the contract, and the schemas of the parts it carries. */
const partsOf = new Map<
  unknown,
  {
    viewers?: z.ZodType<ViewerCounts>;
    availability?: z.ZodType<Availability>;
  }
>(
  pushedEventSchema.options.map(({ shape: { type, ...parts } }) => [
    type.value,
    parts,
  ]),
);

/**
 * The parts of a message that read as the contract's. A message of a type
 * this page does not know gives none. Each part of a known type is read on
 * its own, so one this page cannot read does not lose the other, and the
 * last value of the unreadable one stays in place.
 */
function readEvent(data: unknown): {
  viewers?: ViewerCounts;
  availability?: Availability;
} {
  const message = readJson(data);
  const parts = message && partsOf.get(message.type);
  if (!parts) return {};
  return {
    viewers: parts.viewers?.safeParse(message.viewers).data,
    availability: parts.availability?.safeParse(message.availability).data,
  };
}

/** The object a message's data holds, or undefined. */
function readJson(data: unknown): Record<string, unknown> | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
