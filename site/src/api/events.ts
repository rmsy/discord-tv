import {
  pushedEventSchema,
  type Availability,
  type ViewerCounts,
} from "@discord-tv/shared";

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
      const event = readEvent(data);
      if (!event) return;
      if ("viewers" in event) handlers.onViewers(event.viewers);
      // A handler may have closed the stream.
      if ("availability" in event && !closed) {
        handlers.onAvailability(event.availability);
      }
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

/** The event a message carries, or null when it is not the contract's. */
function readEvent(data: unknown) {
  try {
    return typeof data === "string"
      ? pushedEventSchema.parse(JSON.parse(data))
      : null;
  } catch {
    return null;
  }
}
