// @vitest-environment node
/// <reference types="vite/client" />
import { SITE_CONFIG_PATH, siteConfigSchema } from "@discord-tv/shared";
import { afterEach, describe, expect, test, vi } from "vitest";
import wrangler from "../wrangler.jsonc?raw";
import pageConfig from "../src/api/config.ts?raw";
import pageTunnel from "../src/monitoring/tunnel.ts?raw";
import worker, * as exported from "./index";
import type { Env } from "./index";

const SITE_VERSION_HEADER = "Site-Version";
const TUNNEL_PATH = "/relay";
const vars = { CONTACT_NAME: "Sam", HOME_SERVER_URL: "https://home.example" };

function setup(path: string, build?: string) {
  const assets = {
    fetch: vi.fn(() => Promise.resolve(new Response("the built app"))),
  };
  const env: Env = {
    ...vars,
    ASSETS: assets as unknown as Fetcher,
    SITE_BUILD: build,
  };
  const request = new Request<unknown, IncomingRequestCfProperties>(
    `https://tv.example${path}`,
  );
  return { assets, request, respond: () => worker.fetch(request, env) };
}

test("GET /config answers with the contact name and home server address from variables", async () => {
  const { assets, respond } = setup(SITE_CONFIG_PATH);

  const response = await respond();

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toContain("application/json");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const answer = await response.json();
  expect(answer).toEqual({
    contactName: "Sam",
    homeServerUrl: "https://home.example",
  });
  // The contract accepts the answer and knows every key in it.
  expect(siteConfigSchema.parse(answer)).toEqual(answer);
  expect(assets.fetch).not.toHaveBeenCalled();
});

test("GET /config names the build of the site that answers", async () => {
  const { respond } = setup(SITE_CONFIG_PATH, "cd047d6c335c7ef4");

  const response = await respond();

  expect(response.headers.get(SITE_VERSION_HEADER)).toBe("cd047d6c335c7ef4");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  // The page reads the header by the same name. Its code is written for the
  // browser, so this reads it rather than importing it.
  expect(pageConfig).toContain(
    `export const SITE_VERSION_HEADER = "${SITE_VERSION_HEADER}";`,
  );
});

test("GET /config names no version when the Worker has none to give", async () => {
  const { respond } = setup(SITE_CONFIG_PATH);

  const response = await respond();

  expect(response.headers.has(SITE_VERSION_HEADER)).toBe(false);
});

test("the build is left to vite.config.ts, which builds it into the page too", () => {
  // One written here would name a build no page runs. A key, quoted or not.
  expect(wrangler).not.toMatch(/\bSITE_BUILD"?\s*:/);
});

test("exports the handler alone, as the Workers runtime will start no other", () => {
  expect(Object.keys(exported)).toEqual(["default"]);
});

test("wrangler.jsonc sends the config and tunnel paths to the Worker before the built app", () => {
  // It cannot import the path, so it writes it out, on a line of its own.
  const written = /^\s*"run_worker_first":\s*(\[.*\])/m.exec(wrangler)?.[1];

  expect(JSON.parse(written ?? "[]")).toEqual(
    expect.arrayContaining([SITE_CONFIG_PATH, TUNNEL_PATH]),
  );
});

test("every other request is answered by the built app", async () => {
  const { assets, request, respond } = setup("/assets/index.js");

  const response = await respond();

  expect(await response.text()).toBe("the built app");
  expect(assets.fetch).toHaveBeenCalledWith(request);
});

describe("the tunnel to Sentry", () => {
  const DSN = "https://abc123@o4506.ingest.us.sentry.io/4507";
  const INGEST = "https://o4506.ingest.us.sentry.io/api/4507/envelope/";

  function envelope(dsn: unknown, rest = '{"type":"event"}\n{"message":"x"}') {
    return `${JSON.stringify({ event_id: "e1", dsn })}\n${rest}`;
  }

  function report(
    body: BodyInit | null,
    options: {
      method?: string;
      headers?: Record<string, string>;
      /** The site's own DSN, `DSN` unless given, even as undefined. */
      siteDsn?: string | undefined;
    } = {},
  ) {
    const { method = "POST", headers = {} } = options;
    const siteDsn = "siteDsn" in options ? options.siteDsn : DSN;
    const sentry = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      () =>
        Promise.resolve(
          new Response('{"id":"e1"}', {
            status: 200,
            headers: {
              "X-Sentry-Rate-Limits": "60:error:organization",
              "Set-Cookie": "sentry=1",
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", sentry);
    const env: Env = {
      ...vars,
      ASSETS: { fetch: vi.fn() } as unknown as Fetcher,
      SENTRY_DSN: siteDsn,
    };
    const request = new Request<unknown, IncomingRequestCfProperties>(
      `https://tv.example${TUNNEL_PATH}`,
      // A body that streams needs `duplex` in Node, which the Workers
      // types leave out.
      {
        method,
        body,
        headers,
        duplex: "half",
      } as RequestInit<IncomingRequestCfProperties>,
    );
    return { sentry, env, respond: () => worker.fetch(request, env) };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("forwards the site's envelope to its DSN's host, body only", async () => {
    const body = envelope(DSN);
    const { sentry, respond } = report(body, {
      headers: {
        Cookie: "session=friend",
        Authorization: "Bearer hunter2",
        "X-Forwarded-For": "203.0.113.7",
        "User-Agent": "Friend's browser",
      },
    });

    const response = await respond();

    expect(response.status).toBe(200);
    expect(sentry).toHaveBeenCalledOnce();
    const [url, init] = sentry.mock.calls[0] ?? [];
    expect(url).toBe(INGEST);
    expect(init?.method).toBe("POST");
    expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe(body);
    // None of the friend's headers go on: only the one it sets itself.
    expect([...new Headers(init?.headers).keys()]).toEqual(["content-type"]);
    // Sentry's word on how long to hold off comes back; nothing else does.
    expect(response.headers.get("X-Sentry-Rate-Limits")).toBe(
      "60:error:organization",
    );
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  test("forwards an envelope whose items are not text", async () => {
    const head = new TextEncoder().encode(`${JSON.stringify({ dsn: DSN })}\n`);
    const body = new Uint8Array([...head, 0, 255, 10, 128]);
    const { sentry, respond } = report(body);

    expect((await respond()).status).toBe(200);
    expect(sentry.mock.calls[0]?.[1].body).toEqual(body);
  });

  test.each([
    ["another project", "https://abc123@o4506.ingest.us.sentry.io/999"],
    ["another key", "https://other@o4506.ingest.us.sentry.io/4507"],
    ["another host", "https://abc123@attacker.example/4507"],
    [
      "a host with the same start",
      "https://abc123@o4506.ingest.us.sentry.io.attacker.example/4507",
    ],
    ["plain http", "http://abc123@o4506.ingest.us.sentry.io/4507"],
    ["no DSN", undefined],
    ["a DSN that is not a string", 4507],
  ])("refuses an envelope for %s", async (_, dsn) => {
    const { sentry, respond } = report(envelope(dsn));

    expect((await respond()).status).toBe(403);
    expect(sentry).not.toHaveBeenCalled();
  });

  test("refuses what is not an envelope", async () => {
    const { sentry, respond } = report("not json\n{}");

    expect((await respond()).status).toBe(400);
    expect(sentry).not.toHaveBeenCalled();
  });

  test.each([undefined, ""])(
    "forwards nothing where the site's DSN is %j",
    async (siteDsn) => {
      const { sentry, respond } = report(envelope(DSN), { siteDsn });

      expect((await respond()).status).toBe(404);
      expect(sentry).not.toHaveBeenCalled();
    },
  );

  test("takes only a POST", async () => {
    const { sentry, respond } = report(null, { method: "GET" });

    const response = await respond();

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
    expect(sentry).not.toHaveBeenCalled();
  });

  test("refuses an envelope larger than a report from the page", async () => {
    const { sentry, respond } = report(envelope(DSN, "x".repeat(2 ** 20)));

    expect((await respond()).status).toBe(413);
    expect(sentry).not.toHaveBeenCalled();
  });

  test("refuses a larger one sent without its length, before it ends", async () => {
    const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const { sentry, respond } = report(body);

    expect((await respond()).status).toBe(413);
    expect(sentry).not.toHaveBeenCalled();
    // It stopped reading not long past the limit.
    expect(sent).toBeLessThan(40);
  });

  test("refuses one that says it is larger, before reading it", async () => {
    const { sentry, respond } = report(envelope(DSN), {
      headers: { "Content-Length": String(2 ** 21) },
    });

    expect((await respond()).status).toBe(413);
    expect(sentry).not.toHaveBeenCalled();
  });

  test("answers 502 when Sentry cannot be reached", async () => {
    const { sentry, respond } = report(envelope(DSN));
    sentry.mockRejectedValueOnce(new TypeError("fetch failed"));

    expect((await respond()).status).toBe(502);
  });

  test("is the path the page sends to", () => {
    expect(pageTunnel).toContain(
      `export const TUNNEL_PATH = "${TUNNEL_PATH}";`,
    );
  });
});
