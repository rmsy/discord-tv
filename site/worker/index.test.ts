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

function setup(path: string, version?: WorkerVersionMetadata) {
  const assets = {
    fetch: vi.fn(() => Promise.resolve(new Response("the built app"))),
  };
  const env: Env = {
    ...vars,
    ASSETS: assets as unknown as Fetcher,
    CF_VERSION_METADATA: version,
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

test("GET /config names the version of the site that answers", async () => {
  const { respond } = setup(SITE_CONFIG_PATH, {
    id: "0f6a069e-version",
    tag: "",
    timestamp: "2026-12-11T00:00:00Z",
  });

  const response = await respond();

  expect(response.headers.get(SITE_VERSION_HEADER)).toBe("0f6a069e-version");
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

test("wrangler.jsonc gives the version to the Worker in every environment", () => {
  // A binding is not passed down from the top level to an environment.
  const bindings = wrangler.match(
    /"version_metadata":\s*\{\s*"binding":\s*"CF_VERSION_METADATA"\s*\}/g,
  );

  expect(bindings).toHaveLength(2);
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
