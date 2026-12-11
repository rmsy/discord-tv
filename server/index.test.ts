import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import {
  errorStatus,
  routes,
  withPasscodeQuery,
  type ErrorResponse,
} from "@discord-tv/shared";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  onTestFinished,
  test,
} from "vitest";
import { startServer } from "./index";
import { captureLog } from "./testing/capture-log";
import { FakeClock } from "./testing/fake-clock";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "./testing/harness";
import { readVersion } from "./version";

// What stays true whatever the tickets after this one put behind the routes:
// who is let through, and what an address the contract does not have gets.
const UNKNOWN = "/nothing-here";

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
}, 120_000);
afterAll(() => server.stop());

describe("the whole server, on the fake device", () => {
  test("starts, and says where it listens", () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(server.logEntries()).toContainEqual({
      time: new Date(server.clock.now()).toISOString(),
      level: "info",
      event: "listening",
      url: server.url,
      siteOrigin: server.config.siteOrigin,
      // The harness does not say which commit it runs; `pnpm start` does.
      version: null,
    });
  });

  test("has as many tuners as the device says", () => {
    expect(server.runtime.state.tuners.tunerCount).toBe(4);
  });

  test("checks its sessions on the clock it was given", () => {
    expect(server.clock.pending).toBeGreaterThanOrEqual(1);
  });

  test.each([
    ["GET", routes.channels],
    ["GET", routes.events],
    ["GET", `${routes.hls}/7.1/index.m3u8`],
    ["POST", routes.leave],
    ["GET", UNKNOWN],
  ])(
    "refuses %s %s without the passcode, in a way the page can read",
    async (method, path) => {
      const response = await server.fetch(path, { method, passcode: null });

      expect(response.status).toBe(errorStatus.unauthorized);
      expect(await response.json()).toEqual({
        error: "unauthorized",
      } satisfies ErrorResponse);
      // Without this the browser reports a network error, and the page
      // would show "offline" where it should show "private".
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
        server.config.siteOrigin,
      );
    },
  );

  test("refuses a passcode that is wrong", async () => {
    const response = await server.fetch(UNKNOWN, { passcode: "let me in" });
    expect(response.status).toBe(errorStatus.unauthorized);
  });

  test("lets the passcode through in the header", async () => {
    const response = await server.fetch(UNKNOWN);

    expect(response.status).toBe(errorStatus.bad_request);
    expect(await response.json()).toEqual({ error: "bad_request" });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );
  });

  test("lets the passcode through in the query, and logs it nowhere", async () => {
    const address = withPasscodeQuery(UNKNOWN, TEST_PASSCODE);
    const before = server.logs.length;

    const response = await server.fetch(address, { passcode: null });
    const refused = await server.fetch(
      withPasscodeQuery(UNKNOWN, "not the passcode"),
      { passcode: null },
    );

    expect(response.status).toBe(errorStatus.bad_request);
    expect(refused.status).toBe(errorStatus.unauthorized);
    // Each request is logged once, by its path alone. The server's own work
    // logs too, and can land in between: the guide download it starts with
    // ends whenever the machine lets it. So only the lines about a request
    // are compared here, while every line is searched for secrets below.
    const aboutRequests = server
      .logEntries()
      .slice(before)
      .filter((entry) => String(entry.event).startsWith("request"));
    expect(aboutRequests).toEqual([
      expect.objectContaining({ event: "request", path: UNKNOWN, status: 400 }),
      expect.objectContaining({ event: "request", path: UNKNOWN, status: 401 }),
    ]);
    const all = server.logs.join("\n");
    for (const secret of [
      TEST_PASSCODE,
      encodeURIComponent(TEST_PASSCODE),
      "let me in",
      "not the passcode",
      encodeURIComponent("not the passcode"),
      "passcode=",
      server.fake.deviceAuth,
    ]) {
      expect(all).not.toContain(secret);
    }
  });

  test("answers a preflight from the site, and from nowhere else", async () => {
    const preflight = (origin: string): Promise<Response> =>
      fetch(`${server.url}${routes.watch}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization",
        },
      });

    const fromSite = await preflight(server.config.siteOrigin);
    expect(fromSite.status).toBe(204);
    expect(fromSite.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );

    const fromElsewhere = await preflight("https://elsewhere.example");
    expect(fromElsewhere.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("starting and stopping", () => {
  test("a port that is taken fails the start and leaves nothing running", async () => {
    const clock = new FakeClock();
    const { log, lines } = captureLog(clock);
    const config = { ...server.config, port: Number(new URL(server.url).port) };

    await expect(startServer({ config, clock, log })).rejects.toMatchObject({
      code: "EADDRINUSE",
    });

    expect(clock.pending).toBe(0);
    expect(lines.join("\n")).not.toContain("listening");
  });

  test("stopping frees the port and the clock, and can be asked twice", async () => {
    const second = await startTestServer();
    const folder = dirname(second.config.hlsDir);
    expect(existsSync(folder)).toBe(true);
    expect((await second.fetch(UNKNOWN)).status).toBe(400);

    await second.stop();
    await second.stop();

    expect(second.clock.pending).toBe(0);
    await expect(second.fetch(UNKNOWN)).rejects.toThrow();
    expect(existsSync(folder)).toBe(false);
  }, 120_000);
});

describe("pnpm start", () => {
  /** Starts the entry point as its own process, as `pnpm start` does. */
  function start(env: Record<string, string>) {
    return spawn(process.execPath, ["--import", "tsx", "index.ts"], {
      cwd: import.meta.dirname,
      env: { PATH: process.env.PATH, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  /** Runs it to the end. */
  async function run(env: Record<string, string>) {
    const child = start(env);
    const [stdout, stderr, [code]] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      once(child, "close") as Promise<[number | null]>,
    ]);
    return { stdout, stderr, code };
  }

  test("refuses to start without a passcode, and says so plainly", async () => {
    const { stdout, stderr, code } = await run({
      DEVICE_URL: "http://127.0.0.1:9",
    });

    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr.trim().split("\n")).toEqual([
      "The home server's settings are not right:",
      "  PASSCODE is not set. It is the passcode that friends' links carry.",
    ]);
  }, 30_000);

  test("says which commit it runs, in its log and on every answer", async () => {
    const folder = await mkdtemp(join(tmpdir(), "discord-tv-start-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const child = start({
      PASSCODE: TEST_PASSCODE,
      DEVICE_URL: server.fake.url,
      DEVICE_STREAM_URL: server.fake.streamUrl,
      GUIDE_URL: server.fake.guideUrl,
      SITE_ORIGIN: server.config.siteOrigin,
      ENCODER: "x264",
      HLS_DIR: join(folder, "hls"),
      GUIDE_CACHE_DIR: join(folder, "guide"),
      HOST: "127.0.0.1",
      PORT: String(await freePort()),
    });
    const closed = once(child, "close");
    onTestFinished(async () => {
      child.kill("SIGTERM");
      await closed;
    });

    const said: string[] = [];
    child.stderr.on("data", (chunk: Buffer) => said.push(chunk.toString()));
    let listening: Record<string, unknown> | undefined;
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.includes('"event":"listening"')) {
        listening = JSON.parse(line) as Record<string, unknown>;
        break;
      }
    }
    if (listening === undefined) {
      throw new Error(`It stopped before listening:\n${said.join("")}`);
    }
    // `version.test.ts` checks this is the commit checked out.
    const head = await readVersion();
    expect(head).not.toBeNull();
    expect(listening).toMatchObject({ version: head });

    // Without the passcode, as anyone checking from outside would ask.
    const response = await fetch(`${String(listening.url)}${UNKNOWN}`);
    expect(response.status).toBe(errorStatus.unauthorized);
    expect(response.headers.get("Home-Server-Version")).toBe(head);
  }, 60_000);
});

/** A port nothing listens on, for a server started as its own process. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}
