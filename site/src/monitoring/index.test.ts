import * as Sentry from "@sentry/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import mainSource from "../main.tsx?raw";
import { startMonitoring, traced } from ".";
import { REDACTED } from "./scrub";
import { TUNNEL_PATH } from "./tunnel";

vi.mock("@sentry/react", async (importOriginal) => ({
  ...(await importOriginal<typeof Sentry>()),
  init: vi.fn(),
  getActiveSpan: vi.fn(),
}));

const DSN = "https://abc123@o1.ingest.us.sentry.io/42";

beforeEach(() => {
  vi.mocked(Sentry.init).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function options(): Sentry.BrowserOptions {
  const [given] = vi.mocked(Sentry.init).mock.calls.at(-1) ?? [];
  if (!given) throw new Error("Sentry.init was not called");
  return given;
}

test("a build without a DSN never starts Sentry", () => {
  expect(startMonitoring()).toBe(false);
  expect(startMonitoring("")).toBe(false);
  vi.stubEnv("SENTRY_DSN", "");
  expect(startMonitoring()).toBe(false);

  expect(Sentry.init).not.toHaveBeenCalled();
});

test("a build with a DSN starts Sentry with its release, through the tunnel", () => {
  vi.stubEnv("SENTRY_DSN", DSN);
  vi.stubEnv("SITE_BUILD", "cd047d6c335c7ef4");

  expect(startMonitoring()).toBe(true);

  expect(Sentry.init).toHaveBeenCalledOnce();
  expect(options()).toMatchObject({
    dsn: DSN,
    release: "cd047d6c335c7ef4",
    environment: "production",
    tunnel: TUNNEL_PATH,
    transportOptions: { fetchOptions: { credentials: "omit" } },
    tracesSampleRate: 1,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ["User-Agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: { deny: ["passcode"] },
    },
  });
  // The defaults but the friend's language and time zone, with tracing, and
  // neither Replay nor the feedback widget.
  const { integrations } = options();
  if (typeof integrations !== "function") throw new Error("not a function");
  const defaults = ["Breadcrumbs", "CultureContext", "HttpContext"].map(
    (name) => ({ name }),
  );
  expect(integrations(defaults).map(({ name }) => name)).toEqual([
    "Breadcrumbs",
    "HttpContext",
    "BrowserTracing",
  ]);
});

test("every kind of report is scrubbed before it goes", () => {
  startMonitoring(DSN);
  const { beforeSend, beforeBreadcrumb, beforeSendSpan } = options();
  const secret = "/hls/7.1/index.m3u8?passcode=hunter2";

  const sent = [
    beforeSend?.({ type: undefined, message: secret }, {}),
    beforeBreadcrumb?.({ data: { url: secret } }),
    beforeSendSpan?.({
      trace_id: "t",
      span_id: "s",
      name: `GET ${secret}`,
      start_timestamp: 0,
      status: "ok",
      is_segment: false,
      attributes: { "url.full": secret },
    }),
  ];

  expect(JSON.stringify(sent)).not.toContain("hunter2");
  expect(JSON.stringify(sent)).toContain(REDACTED);
});

test.each([
  ["AbortError: The operation was aborted.", true],
  [
    "NotAllowedError: play() failed because the user didn't interact with the document first.",
    true,
  ],
  ["ResizeObserver loop completed with undelivered notifications.", true],
  ["TypeError: Cannot read properties of undefined", false],
])("ignores %s: %s", (message, ignored) => {
  startMonitoring(DSN);
  const patterns = (options().ignoreErrors ?? []) as RegExp[];

  expect(patterns.some((pattern) => pattern.test(message))).toBe(ignored);
});

describe("which requests get a span", () => {
  test.each([
    ["https://home.example/hls/7.1/index.m3u8?passcode=x", false],
    ["https://home.example/logos/abc.png?passcode=x", false],
    ["https://home.example/events?passcode=x", false],
    ["https://home.example/channels", true],
    ["https://home.example/watch", true],
    ["/config", true],
  ])("while the page loads, %s: %s", (url, spanned) => {
    vi.mocked(Sentry.getActiveSpan).mockReturnValueOnce(
      {} as ReturnType<typeof Sentry.getActiveSpan>,
    );
    expect(traced(url)).toBe(spanned);
  });

  test("none once the page has loaded, such as a heartbeat", () => {
    vi.mocked(Sentry.getActiveSpan).mockReturnValueOnce(undefined);
    expect(traced("https://home.example/watch/heartbeat")).toBe(false);
  });
});

test("main.tsx starts reporting before anything else", () => {
  const firstImport = /^import .*$/m.exec(mainSource)?.[0];
  expect(firstImport).toBe('import "./monitoring/start";');
});
