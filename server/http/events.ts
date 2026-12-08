// `GET /events`: what every open page is pushed (D23). A page gets the whole
// picture as it connects, then the viewer counts and which channels can be
// watched whenever either changes. Every page gets the same events, and none
// carries a tuner count (D5) or anything about a viewer (A5).
import type { PushedEvent } from "@discord-tv/shared";
import { tunerAvailability, viewerCounts } from "../core";
import type { RouteFactory } from "./app";

/**
 * How long a stream can go with nothing sent on it. A connection that says
 * nothing for long enough is taken for dead by what stands between the page
 * and the server, so a comment, which a page ignores, is sent on each one
 * this often.
 */
export const KEEP_ALIVE_MS = 15_000;

type Page = ReadableStreamDefaultController<Uint8Array>;

const encoder = new TextEncoder();

/** One server-sent event with no event name, as the contract has it. */
const frame = (event: PushedEvent): Uint8Array =>
  encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

const KEEP_ALIVE = encoder.encode(": keep-alive\n\n");

/** `GET /events`: a server-sent event stream of `PushedEvent`. */
export const createEventsRoute: RouteFactory = ({ runtime }) => {
  const pages = new Set<Page>();
  let cancelKeepAlive: (() => void) | null = null;

  const forget = (page: Page): void => {
    pages.delete(page);
    if (pages.size > 0) return;
    cancelKeepAlive?.();
    cancelKeepAlive = null;
  };

  const sendToAll = (chunk: Uint8Array): void => {
    for (const page of pages) {
      try {
        page.enqueue(chunk);
      } catch {
        // Its stream has ended some other way. The rest still hear.
        forget(page);
      }
    }
  };

  // One timer for every page, and none while no page is connected, so that
  // nothing is left waiting on the clock once the last one has gone.
  const keepAliveLater = (): void => {
    cancelKeepAlive = runtime.clock.setTimeout(() => {
      cancelKeepAlive = null;
      sendToAll(KEEP_ALIVE);
      if (pages.size > 0) keepAliveLater();
    }, KEEP_ALIVE_MS);
  };

  // Each event is built here from the one value it carries, so nothing else
  // the server's own event may hold now or later is ever pushed.
  runtime.events.on("viewers", ({ viewers }) => {
    sendToAll(frame({ type: "viewers", viewers }));
  });
  runtime.events.on("availability", ({ availability }) => {
    sendToAll(frame({ type: "availability", availability }));
  });

  return (c) => {
    const headers = {
      "Content-Type": "text/event-stream",
      // No cache or proxy keeps any of it.
      "Cache-Control": "no-store",
    };
    // A HEAD request is answered by this handler too, and its body is
    // dropped unread: a stream made for it would never be let go of.
    if (c.req.method !== "GET") return c.body(null, 200, headers);

    let page: Page | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        page = controller;
        // Nothing can change between reading the state and joining `pages`,
        // so the page misses nothing after its snapshot.
        controller.enqueue(
          frame({
            type: "snapshot",
            viewers: viewerCounts(runtime.state.sessions),
            availability: tunerAvailability(runtime.state.tuners),
          }),
        );
        pages.add(controller);
        if (!cancelKeepAlive) keepAliveLater();
      },
      // The page closed the connection, or the server is stopping.
      cancel() {
        if (page) forget(page);
      },
    });
    return c.body(body, 200, headers);
  };
};
