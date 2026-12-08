import {
  designChannels,
  designGuide,
  errorResponses,
  heartbeatRequests,
  heartbeatResponses,
  leaveRequest,
  pushedEvents,
  sessionId,
  viewersWhenBusy,
  watchRequests,
  watchResponses,
} from "@discord-tv/shared/fixtures";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createHomeServerClient,
  type HomeServerClient,
  type HomeServerClientOptions,
} from "./client";
import type { Outcome } from "./outcome";
import type { Fetch } from "./request";
import {
  answering,
  answeringError,
  answeringText,
  FakeEventSource,
  sent,
  silent,
  unreachable,
} from "./testing";

const homeServerUrl = "https://home.example";
// Needs encoding, to show it survives the trip in a header and in a query.
const passcode = "open sesame/1";
const header = "Bearer open%20sesame%2F1";
const query = "passcode=open%20sesame%2F1";

function clientFor(
  fetch?: Fetch,
  options: Partial<HomeServerClientOptions> = {},
) {
  return createHomeServerClient({ homeServerUrl, passcode, fetch, ...options });
}

/** Every route a fetch reaches, each called with a valid request. */
const requests: Record<
  string,
  (client: HomeServerClient, signal?: AbortSignal) => Promise<Outcome<unknown>>
> = {
  channels: (client, signal) => client.channels({ signal }),
  guide: (client, signal) => client.guide({ from: 1, to: 2 }, { signal }),
  watch: (client, signal) => client.watch(watchRequests.start, { signal }),
  heartbeat: (client, signal) =>
    client.heartbeat(heartbeatRequests.still, { signal }),
  leave: (client, signal) => client.leave(leaveRequest, { signal }),
};
const everyRoute = Object.entries(requests);

afterEach(() => {
  vi.useRealTimers();
});

describe("each route", () => {
  test("channels asks GET /channels and answers the channels", async () => {
    const fetch = answering(designChannels);

    const outcome = await clientFor(fetch).channels();

    expect(outcome).toEqual({ ok: true, value: designChannels });
    expect(sent(fetch)).toMatchObject({
      url: "https://home.example/channels",
      method: "GET",
      body: undefined,
    });
  });

  test("guide asks GET /guide for the window and answers its programmes", async () => {
    const fetch = answering(designGuide.today);
    const { from, to } = designGuide.today;

    const outcome = await clientFor(fetch).guide({ from, to });

    expect(outcome).toEqual({ ok: true, value: designGuide.today });
    expect(sent(fetch)).toMatchObject({
      url: `https://home.example/guide?from=${from}&to=${to}`,
      method: "GET",
    });
  });

  test("watch posts the channel and answers where the picture is", async () => {
    const fetch = answering(watchResponses.joined);

    const outcome = await clientFor(fetch).watch(watchRequests.start);

    expect(outcome).toEqual({ ok: true, value: watchResponses.joined });
    expect(sent(fetch)).toMatchObject({
      url: "https://home.example/watch",
      method: "POST",
      body: { channel: "7.1" },
    });
  });

  test("watch sends the session id to change channel", async () => {
    const fetch = answering(watchResponses.started);

    await clientFor(fetch).watch(watchRequests.change);

    expect(sent(fetch).body).toEqual({ channel: "9.1", sessionId });
  });

  test("watch says when the page asks again by itself", async () => {
    const fetch = answering(watchResponses.joined);

    await clientFor(fetch).watch(watchRequests.retry);

    expect(sent(fetch).body).toEqual(watchRequests.retry);
  });

  test("heartbeat posts the session and whether the viewer interacted", async () => {
    const fetch = answering(heartbeatResponses.watching);

    const outcome = await clientFor(fetch).heartbeat(
      heartbeatRequests.interacted,
    );

    expect(outcome).toEqual({ ok: true, value: heartbeatResponses.watching });
    expect(sent(fetch)).toMatchObject({
      url: "https://home.example/watch/heartbeat",
      method: "POST",
      body: { sessionId, interacted: true },
    });
  });

  test("leave posts the session and takes 204 with no body as done", async () => {
    const fetch = vi.fn<Fetch>(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );

    const outcome = await clientFor(fetch).leave(leaveRequest);

    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(sent(fetch)).toMatchObject({
      url: "https://home.example/watch/leave",
      method: "POST",
      body: { sessionId },
    });
  });

  test("a leave as the page closes outlives the page, with the passcode in the query", () => {
    const fetch = answering(null, 200);

    clientFor(fetch).leaveOnClose(sessionId);

    const { url, method, headers, body, init } = sent(fetch);
    expect(url).toBe(`https://home.example/watch/leave?${query}`);
    expect(method).toBe("POST");
    expect(body).toEqual({ sessionId });
    expect(init.keepalive).toBe(true);
    // No header of its own, so the browser sends it without a preflight.
    expect([...headers.keys()]).toEqual([]);
    // A beacon would carry cookies. This does not.
    expect(init.credentials).toBe("omit");
  });

  test.each([
    ["cannot be reached", unreachable()],
    [
      "will not take it",
      vi.fn<Fetch>(() => {
        throw new TypeError("keepalive is not supported");
      }),
    ],
  ])(
    "a leave as the page closes is quiet when the server %s",
    async (_what, fetch) => {
      expect(() => clientFor(fetch).leaveOnClose(sessionId)).not.toThrow();
      // Long enough for an unhandled rejection to show, if there were one.
      await new Promise((resolve) => setTimeout(resolve));
    },
  );

  test("events opens the event stream with the passcode in the query", () => {
    FakeEventSource.reset();
    const client = clientFor(undefined, { EventSource: FakeEventSource });
    const onViewers = vi.fn();

    const stream = client.events({ onViewers, onAvailability: () => {} });
    FakeEventSource.latest.sends(pushedEvents.viewers);
    stream.close();

    expect(FakeEventSource.opened.map(({ url }) => url)).toEqual([
      `https://home.example/events?${query}`,
    ]);
    expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewersWhenBusy);
  });
});

describe("the passcode", () => {
  test.each(everyRoute)("travels in the header of %s", async (_name, ask) => {
    const fetch = answering({});

    await ask(clientFor(fetch));

    const { url, headers } = sent(fetch);
    expect(headers.get("Authorization")).toBe(header);
    expect(url).not.toContain("passcode");
  });

  test("is left out when the link had none, and the server decides", async () => {
    const fetch = answeringError(errorResponses.unauthorized);

    const outcome = await clientFor(fetch, { passcode: null }).channels();

    expect(sent(fetch).headers.has("Authorization")).toBe(false);
    expect(outcome).toEqual({ ok: false, failure: { kind: "private" } });
  });
});

describe("private", () => {
  test.each(everyRoute)(
    "%s is private when the server refuses the passcode",
    async (_name, ask) => {
      const fetch = answeringError(errorResponses.unauthorized);

      expect(await ask(clientFor(fetch))).toEqual({
        ok: false,
        failure: { kind: "private" },
      });
    },
  );
});

describe("offline", () => {
  test.each(everyRoute)(
    "%s is offline when the server cannot be reached",
    async (_name, ask) => {
      expect(await ask(clientFor(unreachable()))).toEqual({
        ok: false,
        failure: { kind: "offline" },
      });
    },
  );

  test.each([
    ["a proxy with nothing behind it", answeringText("Bad Gateway", 502)],
    ["a refusal that is not the server's own", answeringText("", 401)],
    ["JSON refusal that is not the contract's", answering({ no: "way" }, 401)],
    [
      "an error code the contract does not have",
      answering({ error: "teapot" }, 418),
    ],
    ["a good status with the wrong body", answering({ channels: "none" })],
    ["a good status with no JSON", answeringText("<html>", 200)],
  ])("%s is offline, never private", async (_what, fetch) => {
    expect(await clientFor(fetch).channels()).toEqual({
      ok: false,
      failure: { kind: "offline" },
    });
  });

  test("a server that does not answer in time is offline", async () => {
    vi.useFakeTimers();
    const client = clientFor(silent(), { timeoutMs: 5_000 });
    const settled = vi.fn();

    const outcome = client.channels();
    void outcome.then(settled);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await outcome).toEqual({ ok: false, failure: { kind: "offline" } });
  });

  test("watch waits longer, because the picture takes time", async () => {
    vi.useFakeTimers();
    const client = clientFor(silent(), {
      timeoutMs: 5_000,
      watchTimeoutMs: 20_000,
    });
    const settled = vi.fn();

    const outcome = client.watch(watchRequests.start);
    void outcome.then(settled);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await outcome).toEqual({ ok: false, failure: { kind: "offline" } });
  });
});

describe("refused", () => {
  test("a channel that cannot be tuned carries the channels that can be joined", async () => {
    const fetch = answeringError(errorResponses.allTunersBusy);

    const outcome = await clientFor(fetch).watch(watchRequests.start);

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "refused", error: errorResponses.allTunersBusy },
    });
  });

  const otherErrors = Object.entries(errorResponses).filter(
    ([, { error }]) => error !== "unauthorized",
  );
  test.each(otherErrors)(
    "%s reaches the caller as it was sent",
    async (_name, error) => {
      const fetch = answeringError(error);

      expect(await clientFor(fetch).watch(watchRequests.change)).toEqual({
        ok: false,
        failure: { kind: "refused", error },
      });
    },
  );
});

describe("aborted", () => {
  test.each(everyRoute)(
    "%s is aborted when the caller stops it",
    async (_name, ask) => {
      const stopping = new AbortController();

      const outcome = ask(clientFor(silent()), stopping.signal);
      stopping.abort();

      expect(await outcome).toEqual({
        ok: false,
        failure: { kind: "aborted" },
      });
    },
  );

  test("a request that was stopped before it began is never sent", async () => {
    const fetch = answering(designChannels);

    const outcome = await clientFor(fetch).channels({
      signal: AbortSignal.abort(),
    });

    expect(outcome).toEqual({ ok: false, failure: { kind: "aborted" } });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("what the server learns about a viewer", () => {
  test.each(everyRoute)("%s sends no cookies", async (_name, ask) => {
    const fetch = answering({});

    await ask(clientFor(fetch));

    expect(sent(fetch).init.credentials).toBe("omit");
  });

  test("a body carries only what the contract names", async () => {
    const fetch = answering({});
    const client = clientFor(fetch);
    const more = { name: "Sam", favorites: ["7.1"], volume: 0.4 };

    await client.watch({ ...watchRequests.change, ...more });
    await client.heartbeat({ ...heartbeatRequests.still, ...more });
    await client.leave({ ...leaveRequest, ...more });

    expect(sent(fetch, 0).body).toEqual({ channel: "9.1", sessionId });
    expect(sent(fetch, 1).body).toEqual({ sessionId, interacted: false });
    expect(sent(fetch, 2).body).toEqual({ sessionId });
  });

  test.each(everyRoute)(
    "%s sends no header beyond the passcode and the body's type",
    async (_name, ask) => {
      const fetch = answering({});

      await ask(clientFor(fetch));

      const names = [...sent(fetch).headers.keys()];
      expect(
        names.filter(
          (name) => !["authorization", "content-type"].includes(name),
        ),
      ).toEqual([]);
    },
  );
});
