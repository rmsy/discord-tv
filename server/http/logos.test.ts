import { readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import {
  errorStatus,
  logoUrl,
  routes,
  withPasscodeQuery,
  type ChannelLogo,
  type ChannelsResponse,
} from "@discord-tv/shared";
import { errorResponses } from "@discord-tv/shared/fixtures";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { logosFolder } from "../guide";
import { FakeClock } from "../testing/fake-clock";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";
import { LOGO_CACHE_CONTROL } from "./logos";

/** When the fake's guide was downloaded. */
const GUIDE_TIME = Date.UTC(2026, 11, 8, 5, 44);

let server: TestServer;
/** 11.2's logo, the fake's dark one, as `/channels` names it. */
let dark: ChannelLogo;
let folder: string;

beforeAll(async () => {
  server = await startTestServer({ clock: new FakeClock(GUIDE_TIME) });
  folder = logosFolder(server.config.guideCacheDir);
  // The guide is downloaded as the server starts, and the logos after it.
  dark = await vi.waitFor(async () => {
    const response = await server.fetch(routes.channels);
    const { channels } = (await response.json()) as ChannelsResponse;
    const logo = channels.find(({ number }) => number === "11.2")?.logo;
    if (!logo) throw new Error("No logo yet");
    return logo;
  }, 10_000);
}, 120_000);
afterAll(() => server.stop());

/** As an `<img>` asks: the passcode in the query and nowhere else. */
const get = (id: string, passcode: string | null = TEST_PASSCODE) =>
  server.fetch(
    passcode === null ? `${routes.logos}/${id}.png` : logoUrl("", id, passcode),
    { passcode: null },
  );

/** Sends the path exactly as written: fetch would tidy away a `..`. */
const getAsWritten = (
  path: string,
): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(server.url);
    request(
      {
        hostname,
        port,
        path: withPasscodeQuery(path, TEST_PASSCODE),
        headers: { Origin: server.config.siteOrigin },
      },
      (response) => {
        text(response).then(
          (body) => resolve({ status: response.statusCode ?? 0, body }),
          reject,
        );
      },
    )
      .on("error", reject)
      .end();
  });

describe("a logo", () => {
  test("is the copy the server keeps, a PNG for a day", async () => {
    const response = await get(dark.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe(LOGO_CACHE_CONTROL);
    expect(LOGO_CACHE_CONTROL).toMatch(/max-age=86400\b/);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );
    expect(Buffer.from(await response.arrayBuffer())).toEqual(
      await readFile(
        new URL(
          "../testing/fixtures/device/logos/US91694.png",
          import.meta.url,
        ),
      ),
    );
  });

  test("is refused without the passcode, or with a wrong one", async () => {
    for (const passcode of [null, "wrong"]) {
      const response = await get(dark.id, passcode);
      expect(response.status).toBe(errorStatus.unauthorized);
      expect(await response.json()).toEqual(errorResponses.unauthorized);
    }
  });

  test("takes the passcode in the header too, as every route does", async () => {
    const response = await server.fetch(`${routes.logos}/${dark.id}.png`);
    expect(response.status).toBe(200);
  });
});

describe("an unknown or malformed id is a 404", () => {
  test.each([
    ["an id nobody was given", () => "US00000-0000000000"],
    ["a name without its hash", () => dark.id.split("-")[0] ?? ""],
    ["the logos folder's list", () => "logos"],
    ["an id with a dot", () => `${dark.id}.png`],
  ])("%s", async (_name, id) => {
    const response = await get(id());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "unknown_channel" });
  });

  // Sent as written. One whose `..` the server tidies away climbs out of
  // /logos to an address the contract does not have, which is a 400. Node
  // refuses a backslash before the app sees it, with no body. None is served.
  test.each([
    ["no id", () => `${routes.logos}/.png`, 404],
    ["no file", () => `${routes.logos}/`, 404],
    ["the folder", () => routes.logos, 404],
    ["no .png", () => `${routes.logos}/${dark.id}`, 404],
    ["another kind of file", () => `${routes.logos}/${dark.id}.jpg`, 404],
    ["a folder", () => `${routes.logos}/a/${dark.id}.png`, 404],
    ["an encoded slash", () => `${routes.logos}/..%2Fguide.json.png`, 404],
    [
      "an encoded slash in an id",
      () => `${routes.logos}/${dark.id}%2F.png`,
      404,
    ],
    ["encoded dots", () => `${routes.logos}/%2E%2E%2Flogos.json.png`, 404],
    ["a climb", () => `${routes.logos}/../guide/guide.json`, 400],
    ["a climb to the cache", () => `${routes.logos}/../guide.json`, 400],
    ["a backslash", () => `${routes.logos}/..\\logos.json.png`, 400],
  ])("%s", async (_name, path, status) => {
    const served = await getAsWritten(path());
    expect(served.status).toBe(status);
    if (served.body === "") return;
    expect(JSON.parse(served.body)).toEqual({
      error: status === 404 ? "unknown_channel" : "bad_request",
    });
  });

  test("so is a known id whose copy has gone", async ({ onTestFinished }) => {
    const file = join(folder, `${dark.id}.png`);
    const kept = await readFile(file);
    onTestFinished(() => writeFile(file, kept));
    await rm(file);
    const response = await get(dark.id);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "unknown_channel" });
  });

  test("and every refusal is logged by path only", () => {
    expect(server.logs.join("\n")).not.toContain(TEST_PASSCODE);
  });
});
