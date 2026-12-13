import { errorStatus, routes } from "@discord-tv/shared";
import type { Handler, Hono, MiddlewareHandler } from "hono";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadConfig } from "../config";
import { createRuntime } from "../runtime";
import { captureLog, type CapturedLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import { createApp, type ServerContext } from "./app";

// This file is about what `app.ts` does itself: which routes there are, and
// what is put in front of and around them. So the access check and every
// route are stand-ins here, whatever the tickets that own them have made of
// them. `server/index.test.ts` runs the real ones.
const ROUTE_HEADER = "X-Test-Route";
const calls = vi.hoisted(() => ({ access: [] as string[] }));

/** Lets a request through only with `Authorization: Bearer let-me-in`. */
vi.mock("./access", () => ({
  createAccessCheck: (): MiddlewareHandler => async (c, next) => {
    calls.access.push(`${c.req.method} ${c.req.path}`);
    if (c.req.header("Authorization") !== "Bearer let-me-in") {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  },
}));

/** Answers with its own name, or fails when the request asks it to. */
function standIn(name: string): Handler {
  return (c) => {
    if (c.req.query("fail")) throw new Error(`${name} went wrong`);
    return c.json({ route: name }, 200, { [ROUTE_HEADER]: name });
  };
}
vi.mock("./channels", () => ({
  createChannelsRoute: () => standIn("channels"),
}));
vi.mock("./guide", () => ({ createGuideRoute: () => standIn("guide") }));
vi.mock("./watch", () => ({
  createWatchRoutes: () => ({
    watch: standIn("watch"),
    heartbeat: standIn("heartbeat"),
    leave: standIn("leave"),
  }),
}));
vi.mock("./events", () => ({ createEventsRoute: () => standIn("events") }));
vi.mock("./hls", () => ({ createHlsRoute: () => standIn("hls") }));
vi.mock("./logos", () => ({ createLogosRoute: () => standIn("logos") }));

const SITE = "https://tv.isaacmoore.me";
const START = Date.UTC(2026, 11, 8, 19, 0, 0);

/** Every route of the contract, with the stand-in that should answer it. */
const ROUTES = [
  ["GET", routes.channels, "channels"],
  ["GET", `${routes.guide}?from=1&to=2`, "guide"],
  ["POST", routes.watch, "watch"],
  ["POST", routes.heartbeat, "heartbeat"],
  ["POST", routes.leave, "leave"],
  ["GET", routes.events, "events"],
  ["GET", `${routes.hls}/7.1/index.m3u8`, "hls"],
  ["GET", `${routes.hls}/7.1/segment-00042.ts`, "hls"],
  ["GET", `${routes.logos}/US19616-0123456789.png`, "logos"],
] as const;

/** Addresses the contract does not have. */
const UNKNOWN = [
  ["GET", "/"],
  ["GET", "/nothing-here"],
  ["GET", routes.watch],
  ["POST", routes.channels],
  ["DELETE", routes.watch],
] as const;

let app: Hono;
let clock: FakeClock;
let captured: CapturedLog;

beforeEach(() => {
  calls.access.length = 0;
  clock = new FakeClock(START);
  captured = captureLog(clock);
  app = makeApp(null);
});

/** The app on stand-ins, told which commit it runs. */
function makeApp(version: string | null): Hono {
  const { log } = captured;
  const config = loadConfig({
    PASSCODE: "not used by the stand-in",
    DEVICE_URL: "http://device.test",
  });
  const runtime = createRuntime({ clock, log, sessions: config.sessions });
  // The stand-ins reach for nothing else, so the modules are left out.
  return createApp({ config, runtime, log, version } as ServerContext);
}

/** Asks as the page at the site's origin would. */
function ask(
  method: string,
  path: string,
  options: { passcode?: boolean; origin?: string | null } = {},
): Promise<Response> {
  const headers = new Headers();
  const { passcode = true, origin = SITE } = options;
  if (origin !== null) headers.set("Origin", origin);
  if (passcode) headers.set("Authorization", "Bearer let-me-in");
  return Promise.resolve(app.request(path, { method, headers }));
}

describe("every route of the contract", () => {
  test.each(ROUTES)(
    "%s %s is answered by its own handler",
    async (method, path, name) => {
      const response = await ask(method, path);
      expect(response.status).toBe(200);
      expect(response.headers.get(ROUTE_HEADER)).toBe(name);
      expect(await response.json()).toEqual({ route: name });
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
      expect(response.headers.get("Vary")).toContain("Origin");
    },
  );

  // The CORS headers on a refusal and on an error are what let the page
  // tell "private" from "offline" (A3, A4).
  test.each(ROUTES)(
    "%s %s is refused without the passcode, before its handler",
    async (method, path) => {
      const response = await ask(method, path, { passcode: false });
      expect(response.status).toBe(errorStatus.unauthorized);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers.get(ROUTE_HEADER)).toBeNull();
      expect(calls.access).toEqual([`${method} ${path.split("?")[0]}`]);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    },
  );

  test.each(ROUTES)(
    "an error from %s %s is a server error the page can read",
    async (method, path) => {
      const failing = `${path}${path.includes("?") ? "&" : "?"}fail=1`;
      const response = await ask(method, failing);
      expect(response.status).toBe(errorStatus.server_error);
      expect(await response.json()).toEqual({ error: "server_error" });
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    },
  );
});

describe("an address the contract does not have", () => {
  test.each(UNKNOWN)("%s %s is a bad request", async (method, path) => {
    const response = await ask(method, path);
    expect(response.status).toBe(errorStatus.bad_request);
    expect(await response.json()).toEqual({ error: "bad_request" });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
  });

  test.each(UNKNOWN)(
    "%s %s is refused without the passcode all the same",
    async (method, path) => {
      const response = await ask(method, path, { passcode: false });
      expect(response.status).toBe(errorStatus.unauthorized);
      expect(calls.access).toHaveLength(1);
    },
  );
});

describe("CORS", () => {
  test.each([
    "https://tv.isaacmoore.me.evil.example",
    "http://tv.isaacmoore.me",
    "https://tv.isaacmoore.me:8443",
    "http://localhost:5173",
    "null",
  ])("allows no other origin: %s", async (origin) => {
    for (const passcode of [true, false]) {
      const response = await ask("GET", routes.channels, { passcode, origin });
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
    const preflight = await app.request(routes.watch, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers":
          "authorization,content-type,sentry-trace,baggage",
      },
    });
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("a preflight is answered without the passcode", async () => {
    const response = await app.request(routes.watch, {
      method: "OPTIONS",
      headers: {
        Origin: SITE,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers":
          "authorization,content-type,sentry-trace,baggage",
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe(
      "GET,POST",
    );
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
      "Authorization,Content-Type,sentry-trace,baggage",
    );
    expect(response.headers.get("Access-Control-Max-Age")).toBe("600");
    expect(calls.access).toEqual([]);
  });

  test("no credentials are allowed, so the passcode is never a cookie", async () => {
    const response = await ask("GET", routes.channels);
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("what is logged", () => {
  test("a request, by its method, path, status and time taken", async () => {
    await ask("GET", routes.channels);
    await ask("POST", routes.watch, { passcode: false });

    expect(captured.entries()).toEqual([
      {
        time: "2026-12-08T19:00:00.000Z",
        level: "info",
        event: "request",
        method: "GET",
        path: "/channels",
        status: 200,
        ms: 0,
      },
      expect.objectContaining({
        method: "POST",
        path: "/watch",
        status: 401,
      }),
    ]);
  });

  test.each([
    ["GET", `${routes.events}?passcode=hunter2`],
    ["POST", `${routes.leave}?passcode=hunter2`],
    ["GET", `${routes.hls}/7.1/index.m3u8?passcode=hunter2&fail=1`],
    ["GET", `${routes.guide}?from=1&to=2&passcode=hunter2&fail=1`],
    ["GET", "/nothing-here?passcode=hunter2"],
  ])(
    "never the query, which can carry the passcode: %s %s",
    async (method, address) => {
      for (const passcode of [true, false]) {
        await ask(method, address, { passcode });
      }

      const all = captured.lines.join("\n");
      expect(all).not.toContain("hunter2");
      expect(all).not.toContain("?");
      const paths = captured.entries().map((entry) => entry.path);
      expect(paths.length).toBeGreaterThanOrEqual(2);
      expect(new Set(paths)).toEqual(new Set([address.split("?")[0]]));
    },
  );

  test('not a passcode in an address whose "?" arrived encoded', async () => {
    await ask("GET", "/nothing-here%3Fpasscode=hunter2");

    expect(captured.entries()).toEqual([
      expect.objectContaining({
        path: "/nothing-here%3Fpasscode=[redacted]",
        status: 400,
      }),
    ]);
    expect(captured.lines.join("\n")).not.toContain("hunter2");
  });

  test("an error, once, with what went wrong", async () => {
    await ask("GET", `${routes.channels}?fail=1`);

    expect(captured.entries()).toEqual([
      expect.objectContaining({
        level: "error",
        event: "request_failed",
        method: "GET",
        path: "/channels",
        error: expect.objectContaining({
          message: "channels went wrong",
        }) as unknown,
      }),
      expect.objectContaining({ event: "request", status: 500 }),
    ]);
  });

  test("not the playlists and segments that are served, only the ones that are not", async () => {
    await ask("GET", `${routes.hls}/7.1/index.m3u8`);
    await ask("GET", `${routes.hls}/7.1/segment-00042.ts`);
    expect(captured.lines).toEqual([]);

    await ask("GET", `${routes.hls}/7.1/index.m3u8`, { passcode: false });
    expect(captured.entries()).toEqual([
      expect.objectContaining({ path: "/hls/7.1/index.m3u8", status: 401 }),
    ]);
  });

  test("nothing about who asked", async () => {
    await app.request(`${routes.channels}?fail=1`, {
      headers: {
        Origin: SITE,
        Authorization: "Bearer let-me-in",
        "User-Agent": "A Friend's Browser/1.0",
        "X-Forwarded-For": "203.0.113.7",
        Referer: `${SITE}/?passcode=hunter2`,
      },
    });

    const all = captured.lines.join("\n");
    for (const secret of ["Friend", "203.0.113.7", "hunter2", "let-me-in"]) {
      expect(all).not.toContain(secret);
    }
  });
});

describe("which commit answers (issue 368)", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";

  /** Every kind of answer: served, refused, failed, unknown, preflight. */
  function everyAnswer(): Promise<Response[]> {
    return Promise.all([
      ...ROUTES.map(([method, path]) => ask(method, path)),
      ask("GET", routes.channels, { passcode: false }),
      ask("GET", `${routes.channels}?fail=1`),
      ask("GET", "/nothing-here"),
      Promise.resolve(
        app.request(routes.watch, {
          method: "OPTIONS",
          headers: { Origin: SITE, "Access-Control-Request-Method": "POST" },
        }),
      ),
    ]);
  }

  test("is on every answer, with or without the passcode, for the page to read", async () => {
    app = makeApp(COMMIT);
    const answers = await everyAnswer();

    expect(answers.map((answer) => answer.status)).toEqual([
      ...ROUTES.map(() => 200),
      errorStatus.unauthorized,
      errorStatus.server_error,
      errorStatus.bad_request,
      204,
    ]);
    for (const answer of answers) {
      expect(answer.headers.get("Home-Server-Version")).toBe(COMMIT);
    }
    expect(answers[0]?.headers.get("Access-Control-Expose-Headers")).toBe(
      "Home-Server-Version",
    );
  });

  test("is left out when the server could not read it", async () => {
    for (const answer of await everyAnswer()) {
      expect(answer.headers.get("Home-Server-Version")).toBeNull();
    }
  });
});
