import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { gunzipSync } from "node:zlib";
import * as Sentry from "@sentry/node";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from "vitest";
import {
  copyLog,
  flushMonitoring,
  sampleTrace,
  scrub,
  sentryOptions,
  startMonitoring,
  traceShare,
} from "./instrument";
import { startFakeDevice } from "./testing/fake-device";
import { TEST_PASSCODE } from "./testing/harness";
import { readVersion } from "./version";

type SamplingContext = Parameters<typeof sampleTrace>[0];

const DSN = "https://public@o1.ingest.us.sentry.io/2";

/** A request from a page, as Sentry's HTTP server span is sampled. */
function incoming(path: string, parentSampled?: boolean): SamplingContext {
  return {
    name: "GET",
    attributes: { "sentry.op": "http.server", "url.path": path },
    parentSampled,
    inheritOrSampleWith: (fallback) =>
      parentSampled === undefined ? fallback : Number(parentSampled),
  };
}

describe("traces", () => {
  test.each([
    ["/hls/7.1/index.m3u8", 0],
    ["/hls/7.1/segment-12.ts", 0],
    ["/hls", 0],
    ["/logos/abc123.png", 0],
    ["/events", 0],
    ["/watch/heartbeat", 0.1],
    ["/watch", 1],
    ["/watch/leave", 1],
    ["/channels", 1],
    ["/guide", 1],
    ["/hlsx", 1],
    ["/eventsx", 1],
  ])("keeps %s at %d", (path, share) => {
    expect(traceShare(path)).toBe(share);
    expect(sampleTrace(incoming(path))).toBe(share);
  });

  test("follows the page's trace, except where nothing is traced", () => {
    expect(sampleTrace(incoming("/channels", false))).toBe(0);
    expect(sampleTrace(incoming("/watch/heartbeat", true))).toBe(1);
    expect(sampleTrace(incoming("/hls/7.1/index.m3u8", true))).toBe(0);
    expect(sampleTrace(incoming("/events", true))).toBe(0);
  });

  test("starts none for the server's own work", () => {
    const poll: SamplingContext = {
      name: "GET 192.168.1.50",
      attributes: { "sentry.op": "http.client", "url.path": "/status.json" },
      inheritOrSampleWith: (fallback) => fallback,
    };
    expect(sampleTrace(poll)).toBe(0);
    const noPath = { ...poll, attributes: { "sentry.op": "http.server" } };
    expect(sampleTrace(noPath)).toBe(0);
  });
});

describe("scrubbing", () => {
  test("blanks a secret anywhere in what is sent", () => {
    const loop = new Error("one ?passcode=hunter2");
    loop.cause = new Error("two", { cause: loop });
    const cyclic: Record<string, unknown> = {
      message: "GET /events?passcode=hunter2 failed",
    };
    cyclic.self = cyclic;
    const scrubbed = scrub({
      url: "https://tv-home.isaacmoore.me/hls/7.1/index.m3u8?passcode=let%20me%20in&start=4",
      guide:
        "https://api.hdhomerun.com/api/xmltv?DeviceAuth=device-secret-0000",
      header: "Authorization: Bearer hunter2",
      passcode: "hunter2",
      query: [
        ["passcode", "hunter2"],
        ["start", "4"],
      ],
      error: new Error("bad ?passcode=hunter2"),
      cyclic,
      loop,
      count: 3,
    });

    const text = JSON.stringify({
      ...scrubbed,
      cyclic: undefined,
      loop: undefined,
    });
    for (const secret of ["hunter2", "let%20me%20in", "device-secret-0000"]) {
      expect(text).not.toContain(secret);
    }
    expect(scrubbed).toMatchObject({
      url: "https://tv-home.isaacmoore.me/hls/7.1/index.m3u8?passcode=[redacted]&start=4",
      passcode: "[redacted]",
      query: [
        ["passcode", "[redacted]"],
        ["start", "4"],
      ],
      error: { name: "Error", message: "bad ?passcode=[redacted]" },
      count: 3,
    });
    expect(scrubbed.cyclic.message).toBe(
      "GET /events?passcode=[redacted] failed",
    );
    expect(scrubbed.cyclic.self).toBe(scrubbed.cyclic);
    const loopCopy = scrubbed.loop as unknown as {
      message: string;
      cause: { cause: unknown };
    };
    expect(loopCopy.message).toBe("one ?passcode=[redacted]");
    expect(loopCopy.cause.cause).toBe(loopCopy);
  });

  test("leaves out the viewer and the request's headers from an error", async () => {
    const options = sentryOptions(DSN, "abc");
    const event = await options.beforeSend?.(
      {
        type: undefined,
        message: "failed at /boom?passcode=hunter2",
        user: { ip_address: "203.0.113.9" },
        request: {
          url: "http://127.0.0.1/boom?passcode=hunter2",
          query_string: "passcode=hunter2",
          headers: { Authorization: "Bearer hunter2", "User-Agent": "Safari" },
          cookies: { session: "x" },
          data: "{}",
        },
      },
      {},
    );

    expect(event).toEqual({
      type: undefined,
      message: "failed at /boom?passcode=[redacted]",
      request: {
        url: "http://127.0.0.1/boom?passcode=[redacted]",
        query_string: "passcode=[redacted]",
      },
    });
  });

  test("leaves out the viewer's browser from a span", () => {
    const options = sentryOptions(DSN, "abc");
    const span = options.beforeSendSpan?.({
      trace_id: "t",
      span_id: "s",
      name: "GET /channels",
      start_timestamp: 0,
      status: "ok",
      is_segment: true,
      attributes: {
        "url.full": "http://127.0.0.1/channels?passcode=hunter2",
        "user_agent.original": "Safari",
        "http.route": "/channels",
      },
    });

    expect(span?.attributes).toEqual({
      "url.full": "http://127.0.0.1/channels?passcode=[redacted]",
      "http.route": "/channels",
    });
  });

  test("collects no viewer data, and no query's passcode", () => {
    expect(sentryOptions(DSN, null)).toMatchObject({
      dsn: DSN,
      release: undefined,
      environment: "production",
      serverName: "home-server",
      integrations: [expect.objectContaining({ name: "OnUnhandledRejection" })],
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: { deny: ["passcode"] },
        stackFrameVariables: false,
      },
    });
  });
});

describe("logs", () => {
  test("copies warnings, errors and a few events, with flat fields", () => {
    const warn = vi.spyOn(Sentry.logger, "warn").mockImplementation(() => {});
    const error = vi.spyOn(Sentry.logger, "error").mockImplementation(() => {});
    const info = vi.spyOn(Sentry.logger, "info").mockImplementation(() => {});

    copyLog("warn", "transcode_failed", {
      channel: "7.1",
      code: 3,
      deviceError: null,
      error: { name: "Error", message: "gone" },
    });
    copyLog("error", "tick_failed", { error: { name: "Error" } });
    copyLog("info", "request", { path: "/channels", status: 200 });
    copyLog("info", "status_poll_recovered", {});
    for (const event of [
      "listening",
      "transcode_started",
      "transcode_stopped",
      "guide_downloaded",
    ]) {
      copyLog("info", event, { channel: "7.1" });
    }

    expect(warn).toHaveBeenCalledWith("transcode_failed", {
      channel: "7.1",
      code: 3,
      error: '{"name":"Error","message":"gone"}',
    });
    expect(error).toHaveBeenCalledWith("tick_failed", {
      error: '{"name":"Error"}',
    });
    expect(info.mock.calls.map(([event]) => event)).toEqual([
      "listening",
      "transcode_started",
      "transcode_stopped",
      "guide_downloaded",
    ]);
    vi.restoreAllMocks();
  });
});

describe("starting", () => {
  test.each([
    ["no DSN", {}],
    ["an empty one", { SENTRY_DSN: "" }],
    ["one that is not a DSN", { SENTRY_DSN: "https://sentry.io/2" }],
  ])("starts nothing with %s", async (_, env) => {
    expect(await startMonitoring(env)).toBe(false);
    expect(Sentry.isInitialized()).toBe(false);
  });

  test("keeps a stopping server waiting for nothing when not started", async () => {
    const started = performance.now();
    await flushMonitoring(60_000);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

/** What Sentry was sent, as it would receive it. */
interface Envelope {
  text: string;
  items: { type: string; payload: Record<string, unknown> }[];
}

function readEnvelope(body: Buffer, gzipped: boolean): Envelope {
  const text = (gzipped ? gunzipSync(body) : body).toString("utf8");
  const [, ...lines] = text.split("\n").filter((line) => line !== "");
  const items: Envelope["items"] = [];
  for (let at = 0; at + 1 < lines.length; at += 2) {
    const header = JSON.parse(lines[at] ?? "{}") as { type: string };
    const payload = JSON.parse(lines[at + 1] ?? "{}") as Record<
      string,
      unknown
    >;
    items.push({ type: header.type, payload });
  }
  return { text, items };
}

/**
 * Stands in for Sentry, and for anything else a test points at it, such as
 * the guide's download: what it was sent, as Sentry would receive it, and
 * the address of every other request.
 */
async function startSink() {
  const envelopes: Envelope[] = [];
  const outgoing: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.url?.includes("/envelope")) {
        envelopes.push(
          readEnvelope(
            Buffer.concat(chunks),
            request.headers["content-encoding"] === "gzip",
          ),
        );
      } else {
        outgoing.push(request.url ?? "");
      }
      response.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    envelopes,
    outgoing,
    url,
    /** The DSN that sends to it. */
    dsn: url.replace("://", "://public@") + "/1",
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** What each log line that reached Sentry says. */
const logBodies = (envelopes: Envelope[]): string[] =>
  envelopes.flatMap(({ items }) =>
    items
      .filter((item) => item.type === "log")
      .flatMap(({ payload }) => (payload.items ?? []) as { body: string }[])
      .map(({ body }) => body),
  );

describe("a server started behind it", () => {
  let sink: Awaited<ReturnType<typeof startSink>>;
  let app: ChildProcess;
  let appUrl = "";
  let said = "";

  beforeAll(async () => {
    sink = await startSink();

    app = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        "./instrument.ts",
        "testing/instrumented-app.ts",
      ],
      {
        cwd: import.meta.dirname,
        env: {
          ...process.env,
          SENTRY_DSN: sink.dsn,
          SINK_URL: sink.url,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    app.stderr?.on("data", (chunk) => (said += String(chunk)));
    const [port] = (await Promise.race([
      once(app.stdout!, "data"),
      once(app, "exit").then(() => {
        throw new Error(`the app stopped: ${said}`);
      }),
    ])) as [Buffer];
    appUrl = `http://127.0.0.1:${String(port).trim()}`;

    const asked = await fetch(`${appUrl}/boom?passcode=hunter2&start=4`, {
      headers: {
        Authorization: "Bearer hunter2",
        Cookie: "session=cookie-secret",
        "User-Agent": "Viewer-Browser/1.0",
      },
    });
    expect(asked.status).toBe(500);
    for (const path of [
      "/hls/7.1/index.m3u8?passcode=hunter2",
      "/logos/abc.png?passcode=hunter2",
      "/events?passcode=hunter2",
    ]) {
      await (await fetch(`${appUrl}${path}`)).text();
    }
    await (await fetch(`${appUrl}/flush`)).text();
  }, 30_000);

  afterAll(async () => {
    const exited = once(app, "exit");
    if (app.kill()) await exited;
    await sink.close();
  });

  const all = (): string => sink.envelopes.map(({ text }) => text).join("\n");
  const items = (type: string) =>
    sink.envelopes.flatMap(({ items }) =>
      items.filter((item) => item.type === type),
    );

  test("reports the error a route throws, with the release", async () => {
    const [error] = items("event");
    expect(error, all()).toBeDefined();
    expect(error?.payload).toMatchObject({
      release: (await readVersion()) ?? undefined,
      environment: "production",
      server_name: "home-server",
      exception: {
        values: [
          expect.objectContaining({
            value: "failed at /boom?passcode=[redacted]",
          }),
        ],
      },
    });
  });

  test("sends no passcode, DeviceAuth, header, cookie or browser", () => {
    // The download itself went out with its DeviceAuth.
    expect(sink.outgoing).toContain("/api/xmltv?DeviceAuth=device-secret-0000");
    const text = all();
    expect(text).not.toBe("");
    for (const secret of [
      "hunter2",
      "device-secret-0000",
      "cookie-secret",
      "Viewer-Browser",
      "Bearer",
    ]) {
      expect(text).not.toContain(secret);
    }
    // The viewer's address, which the request's span carries otherwise.
    expect(text).not.toContain("client.address");
    const [error] = items("event");
    expect(error?.payload.user).toBeUndefined();
    expect(error?.payload.request).not.toHaveProperty("headers");
    expect(error?.payload.request).not.toHaveProperty("cookies");
  });

  test("traces the request, but not HLS, logos or the event stream", () => {
    type Span = { attributes: Record<string, { value?: unknown }> };
    const seen = items("span").flatMap(({ payload }) =>
      ((payload.items ?? []) as Span[]).map(
        ({ attributes }) => attributes["url.path"]?.value,
      ),
    );
    expect(seen).toContain("/boom");
    expect(seen).toContain("/api/xmltv");
    for (const path of ["/hls/7.1/index.m3u8", "/logos/abc.png", "/events"]) {
      expect(seen).not.toContain(path);
    }
  });

  test("copies the warning and the error to its logs, redacted", () => {
    const bodies = logBodies(sink.envelopes);
    expect(bodies).toEqual(
      expect.arrayContaining(["careless", "listening", "request_failed"]),
    );
    expect(bodies).not.toContain("request");
  });
});

describe("the home server, told to stop", () => {
  test("sends Sentry the lines it still holds before it exits", async () => {
    const sink = await startSink();
    const fake = await startFakeDevice();
    const folder = await mkdtemp(join(tmpdir(), "discord-tv-stop-"));
    onTestFinished(async () => {
      await sink.close();
      await fake.stop();
      await rm(folder, { recursive: true, force: true });
    });

    // As `pnpm start` runs it, with a guide that cannot be downloaded, so
    // that it warns as soon as it starts.
    const server = spawn(
      process.execPath,
      ["--import", "tsx", "--import", "./instrument.ts", "index.ts"],
      {
        cwd: import.meta.dirname,
        env: {
          PATH: process.env.PATH,
          SENTRY_DSN: sink.dsn,
          PASSCODE: TEST_PASSCODE,
          DEVICE_URL: fake.url,
          DEVICE_STREAM_URL: fake.streamUrl,
          GUIDE_URL: "http://127.0.0.1:9/api/xmltv",
          SITE_ORIGIN: "http://site.test",
          ENCODER: "x264",
          HLS_DIR: join(folder, "hls"),
          GUIDE_CACHE_DIR: join(folder, "guide"),
          HOST: "127.0.0.1",
          PORT: String(await freePort()),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const exited = once(server, "exit") as Promise<[number | null]>;
    onTestFinished(async () => {
      if (server.kill("SIGKILL")) await exited;
    });
    let said = "";
    server.stderr.on("data", (chunk: Buffer) => (said += String(chunk)));

    // Once it listens, and so stops on SIGTERM as `pnpm start` does.
    const waiting = new Set(["listening", "guide_download_failed"]);
    for await (const line of createInterface({ input: server.stdout })) {
      for (const event of waiting) {
        if (line.includes(`"event":"${event}"`)) waiting.delete(event);
      }
      if (waiting.size === 0) break;
    }
    // What it writes while stopping must not fill the pipe.
    server.stdout.resume();
    // Sentry sends log lines every 5 seconds: none has gone yet.
    expect(logBodies(sink.envelopes)).toEqual([]);
    server.kill("SIGTERM");
    const [code] = await exited;

    expect(code, said).toBe(0);
    expect(logBodies(sink.envelopes)).toEqual(
      expect.arrayContaining(["listening", "guide_download_failed"]),
    );
  }, 30_000);
});

/** A port nothing listens on, as the server does not take 0. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
