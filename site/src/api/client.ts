import {
  channelsResponseSchema,
  guideResponseSchema,
  heartbeatResponseSchema,
  passcodeHeaders,
  routes,
  watchResponseSchema,
  withPasscodeQuery,
  type ChannelsResponse,
  type GuideQuery,
  type GuideResponse,
  type HeartbeatRequest,
  type HeartbeatResponse,
  type LeaveRequest,
  type SessionId,
  type WatchRequest,
  type WatchResponse,
} from "@discord-tv/shared";
import { z } from "zod";
import {
  openEventStream,
  type EventSourceConstructor,
  type EventStream,
  type EventStreamHandlers,
} from "./events";
import type { Outcome } from "./outcome";
import { browserFetch, call, type Fetch } from "./request";

export interface RequestOptions {
  /** Stops the request. Its outcome is then `aborted`. */
  signal?: AbortSignal;
}

export interface HomeServerClientOptions {
  /** `homeServerUrl` from the site's `/config`. */
  homeServerUrl: string;
  /** From the link or the browser. Null when neither has one. */
  passcode: string | null;
  /** How long a request waits before the server counts as offline. 10 seconds unless set. */
  timeoutMs?: number;
  /**
   * How long `watch` waits, a minute unless set. It is longer because the
   * server answers only once the picture is ready.
   */
  watchTimeoutMs?: number;
  fetch?: Fetch;
  EventSource?: EventSourceConstructor;
}

/** Every route of the contract, typed. No method throws. */
export interface HomeServerClient {
  /** Every channel friends can watch, with now and next. */
  channels(options?: RequestOptions): Promise<Outcome<ChannelsResponse>>;
  /** Every programme on between two moments, per channel. */
  guide(
    window: GuideQuery,
    options?: RequestOptions,
  ): Promise<Outcome<GuideResponse>>;
  /**
   * Starts, joins or changes channel. The answer comes once the picture is
   * ready. A channel that cannot be tuned is a `refused` failure carrying a
   * `TuneFailure`.
   */
  watch(
    request: WatchRequest,
    options?: RequestOptions,
  ): Promise<Outcome<WatchResponse>>;
  /** One heartbeat. `startHeartbeat` sends them on time. */
  heartbeat(
    request: HeartbeatRequest,
    options?: RequestOptions,
  ): Promise<Outcome<HeartbeatResponse>>;
  /** The viewer chose "Stop" or changed their mind. */
  leave(
    request: LeaveRequest,
    options?: RequestOptions,
  ): Promise<Outcome<void>>;
  /**
   * A leave that survives the page closing. Call it from `pagehide`. Nothing
   * comes back: the page is gone before the answer.
   */
  leaveOnClose(sessionId: SessionId): void;
  /** Viewer counts and availability, pushed, for as long as it is open. */
  events(handlers: EventStreamHandlers): EventStream;
}

const noBodySchema = z.void();

export function createHomeServerClient({
  homeServerUrl,
  passcode,
  timeoutMs,
  watchTimeoutMs = 60_000,
  fetch = browserFetch,
  EventSource,
}: HomeServerClientOptions): HomeServerClient {
  const headers = passcode === null ? undefined : passcodeHeaders(passcode);
  /** For what cannot set a header: the event stream and a leave on close. */
  const withPasscode = (path: string) => {
    const url = homeServerUrl + path;
    return passcode === null ? url : withPasscodeQuery(url, passcode);
  };
  const ask = <T>(
    path: string,
    schema: z.ZodType<T>,
    request: { body?: unknown; signal?: AbortSignal; timeoutMs?: number },
  ) =>
    call({
      timeoutMs,
      ...request,
      url: homeServerUrl + path,
      headers,
      schema,
      fetch,
    });

  // Each body is written out field by field, so nothing a caller happens to
  // hold ever travels with it: the session id is all the server learns (A5).
  return {
    channels: ({ signal } = {}) =>
      ask(routes.channels, channelsResponseSchema, { signal }),
    guide: ({ from, to }, { signal } = {}) =>
      ask(`${routes.guide}?from=${from}&to=${to}`, guideResponseSchema, {
        signal,
      }),
    watch: ({ channel, sessionId, retry }, { signal } = {}) =>
      ask(routes.watch, watchResponseSchema, {
        body: { channel, sessionId, retry },
        signal,
        timeoutMs: watchTimeoutMs,
      }),
    heartbeat: ({ sessionId, interacted }, { signal } = {}) =>
      ask(routes.heartbeat, heartbeatResponseSchema, {
        body: { sessionId, interacted },
        signal,
      }),
    leave: ({ sessionId }, { signal } = {}) =>
      ask(routes.leave, noBodySchema, { body: { sessionId }, signal }),
    leaveOnClose(sessionId) {
      // What `navigator.sendBeacon` would send, as a fetch that outlives the
      // page, because a beacon always carries cookies and nothing about the
      // viewer may travel (A5). Like a beacon it cannot wait for a preflight
      // as the page closes: so the passcode is in the query, and the body is
      // a plain string, which the server reads as JSON whatever its type.
      try {
        fetch(withPasscode(routes.leave), {
          method: "POST",
          body: JSON.stringify({ sessionId }),
          keepalive: true,
          credentials: "omit",
        }).catch(() => {});
      } catch {
        // The browser would not take it. The session ends when its
        // heartbeats stop.
      }
    },
    events: (handlers) =>
      openEventStream(withPasscode(routes.events), handlers, EventSource),
  };
}
