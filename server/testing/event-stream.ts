import { pushedEventSchema, type PushedEvent } from "@discord-tv/shared";
import { expect } from "vitest";

/** A page's `GET /events` stream, read one server-sent event at a time. */
export interface EventStream {
  /** Kept, so that the connection stays open for as long as the test reads. */
  response: Response;
  /** The next thing sent, as sent: an event's lines, or a comment's. */
  raw: () => Promise<string>;
  /** The next event, keep-alive comments on the way skipped. */
  event: () => Promise<PushedEvent>;
  /** Closes the connection, as a page that goes away does. */
  close: () => Promise<void>;
}

/**
 * Reads the answer to `GET /events` as a page would, and checks each thing
 * sent on the way: it never counts the tuners or says who watches, and an
 * event is one line of data holding one of the contract's events and
 * nothing more.
 */
export function readEventStream(response: Response): EventStream {
  if (!response.body) throw new Error("The event stream has no body");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let unread = "";

  const raw = async (): Promise<string> => {
    for (;;) {
      const end = unread.indexOf("\n\n");
      if (end !== -1) {
        const sent = unread.slice(0, end);
        unread = unread.slice(end + 2);
        expect(sent).not.toMatch(/tuner|session|\d+\.\d+\.\d+\.\d+/i);
        return sent;
      }
      const { done, value } = await reader.read();
      if (done) throw new Error("The event stream ended");
      unread += value;
    }
  };

  const event = async (): Promise<PushedEvent> => {
    for (;;) {
      const sent = await raw();
      // A keep-alive comment, which a page ignores.
      if (sent.startsWith(":")) continue;
      // No event name, no id: one line of data and nothing else.
      expect(sent).toMatch(/^data: [^\n]*$/);
      const data = JSON.parse(sent.slice("data: ".length)) as unknown;
      const pushed = pushedEventSchema.parse(data);
      // The schema drops what it does not name: equal means nothing else.
      expect(pushed).toEqual(data);
      return pushed;
    }
  };

  return {
    response,
    raw,
    event,
    // A stream the server ended has nothing left to close.
    close: () => reader.cancel().catch(() => {}),
  };
}
