// @vitest-environment node
/// <reference types="vite/client" />
import { SITE_CONFIG_PATH, siteConfigSchema } from "@discord-tv/shared";
import { expect, test, vi } from "vitest";
import wrangler from "../wrangler.jsonc?raw";
import pageConfig from "../src/api/config.ts?raw";
import worker, * as exported from "./index";
import type { Env } from "./index";

const SITE_VERSION_HEADER = "Site-Version";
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

test("wrangler.jsonc sends the config path to the Worker before the built app", () => {
  // It cannot import the path, so it writes it out, on a line of its own.
  const written = /^\s*"run_worker_first":\s*(\[.*\])/m.exec(wrangler)?.[1];

  expect(JSON.parse(written ?? "[]")).toContain(SITE_CONFIG_PATH);
});

test("every other request is answered by the built app", async () => {
  const { assets, request, respond } = setup("/assets/index.js");

  const response = await respond();

  expect(await response.text()).toBe("the built app");
  expect(assets.fetch).toHaveBeenCalledWith(request);
});
