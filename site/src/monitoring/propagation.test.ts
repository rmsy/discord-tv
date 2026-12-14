import * as Sentry from "@sentry/react";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { createHomeServerClient } from "../api/client";
import { startMonitoring } from ".";
import { toHomeServerRoute, traceToHomeServer } from "./propagation";
import { TUNNEL_PATH } from "./tunnel";

// The real SDK, with the page's own client for the home server, up to the
// request that would leave the page.
const DSN = "https://abc123@o1.ingest.us.sentry.io/42";
const HOME = "https://home.example";
const SESSION = "4f1c2b0e-8d3a-4c5e-9f6a-7b8c9d0e1f2a";

/** Every request the page made, but the SDK's own, with its headers. */
const requests: { url: string; headers: Headers }[] = [];

function headersOf(url: string): Headers {
  const found = requests.findLast((request) => request.url === url);
  if (!found) throw new Error(`Nothing asked for ${url}`);
  return found.headers;
}

/** Whether the request to `url` carried the page's trace. */
function carriesTrace(url: string): boolean {
  const headers = headersOf(url);
  return headers.has("sentry-trace") || headers.has("baggage");
}

beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith(TUNNEL_PATH)) {
        requests.push({ url, headers: new Headers(init?.headers) });
      }
      return Promise.resolve(Response.json({}));
    }),
  );
  startMonitoring(DSN, "test-release");
});

beforeEach(() => {
  requests.length = 0;
  traceToHomeServer(HOME);
  // The page loading or moving, as when it opens: a trace of its own.
  const client = Sentry.getClient();
  if (!client) throw new Error("Sentry did not start");
  Sentry.startBrowserTracingNavigationSpan(client, { name: "/" });
});

afterAll(async () => {
  await Sentry.close();
  vi.unstubAllGlobals();
});

function client() {
  return createHomeServerClient({ homeServerUrl: HOME, passcode: "pw" });
}

test("the page's requests to the home server carry its trace", async () => {
  const home = client();

  await home.channels();
  await home.guide({ from: 1_765_692_000_000, to: 1_765_713_600_000 });
  await home.watch({ channel: "5.1", sessionId: SESSION });
  await home.heartbeat({ sessionId: SESSION, interacted: false });
  await home.leave({ sessionId: SESSION });

  const page = Sentry.getActiveSpan()?.spanContext().traceId;
  for (const path of [
    "/channels",
    "/guide?from=1765692000000&to=1765713600000",
    "/watch",
    "/watch/heartbeat",
    "/watch/leave",
  ]) {
    const headers = headersOf(HOME + path);
    // The page's own trace, sampled, so that the server keeps its part.
    expect(headers.get("sentry-trace"), path).toMatch(
      new RegExp(`^${page}-[0-9a-f]{16}-1$`),
    );
    expect(headers.get("baggage"), path).toContain(`sentry-trace_id=${page}`);
    // Beside the passcode, not in its place.
    expect(headers.get("authorization"), path).toBe("Bearer pw");
  }
});

test("nothing carries the trace before /config names the home server", async () => {
  traceToHomeServer("not an address");

  await client().channels();

  expect(carriesTrace(`${HOME}/channels`)).toBe(false);
});

test("once the page has loaded, a heartbeat carries nothing", async () => {
  Sentry.getActiveSpan()?.end();
  const home = client();

  await home.heartbeat({ sessionId: SESSION, interacted: false });
  await home.watch({ channel: "5.1", sessionId: SESSION });

  // The server traces them by itself, rather than take a trace marked as
  // not sampled for its own.
  expect(carriesTrace(`${HOME}/watch/heartbeat`)).toBe(false);
  expect(carriesTrace(`${HOME}/watch`)).toBe(false);
});

test("the leave sent as the page closes stays a request with no preflight", async () => {
  client().leaveOnClose(SESSION);
  await vi.waitFor(() => expect(requests).toHaveLength(1));

  expect(requests[0]?.url).toBe(`${HOME}/watch/leave?passcode=pw`);
  expect(carriesTrace(`${HOME}/watch/leave?passcode=pw`)).toBe(false);
});

test.each([
  ["the picture's playlist", `${HOME}/hls/5.1/index.m3u8?passcode=pw`],
  ["a segment", `${HOME}/hls/5.1/12.ts?passcode=pw`],
  ["a logo", `${HOME}/logos/abc.png?passcode=pw`],
  ["the event stream", `${HOME}/events?passcode=pw`],
  ["a route with a query", `${HOME}/channels?passcode=pw`],
  ["the guide with more in its query", `${HOME}/guide?from=1&to=2&passcode=pw`],
  ["a route it does not have", `${HOME}/channels/5.1`],
  ["another origin", "https://other.example/channels"],
  ["an origin that starts like it", "https://home.example.evil/channels"],
  ["another port", "https://home.example:8443/channels"],
  ["the page's own Worker", "/config"],
])("%s does not carry the trace", async (_, url) => {
  await fetch(url);

  expect(carriesTrace(url)).toBe(false);
});

describe("the home server's address", () => {
  test.each([
    ["with a slash after it", "https://home.example/", `${HOME}/channels`],
    ["in capitals", "https://HOME.example", `${HOME}/channels`],
    ["with a port", "http://localhost:8080", "http://localhost:8080/watch"],
    ["under a path", "https://example.com/tv/", "https://example.com/tv/watch"],
  ])("%s", (_, address, url) => {
    traceToHomeServer(address);

    expect(toHomeServerRoute(url)).toBe(true);
  });

  test("one that is not an address names no route", () => {
    traceToHomeServer("not an address");

    expect(toHomeServerRoute(`${HOME}/channels`)).toBe(false);
  });
});
