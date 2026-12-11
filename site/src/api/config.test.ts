import { siteConfig } from "@discord-tv/shared/fixtures";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  loadSiteConfig,
  reloadedWithNothingOn,
  reloadSite,
  SITE_VERSION_HEADER,
} from "./config";
import type { Fetch } from "./request";
import { answering, answeringText, sent, unreachable } from "./testing";

test("reads the home server address and the contact name from the Worker", async () => {
  const fetch = answering(siteConfig);

  expect(await loadSiteConfig({ fetch })).toEqual({
    contactName: "Isaac",
    homeServerUrl: "https://tv-home.isaacmoore.me",
  });
  expect(sent(fetch)).toMatchObject({ url: "/config", method: "GET" });
  expect(sent(fetch).headers.has("Authorization")).toBe(false);
});

test("the address comes back with no trailing slash, ready for a route", async () => {
  const fetch = answering({
    contactName: "Sam",
    homeServerUrl: "http://localhost:8080/",
  });

  expect(await loadSiteConfig({ fetch })).toEqual({
    contactName: "Sam",
    homeServerUrl: "http://localhost:8080",
  });
});

test("names the version of the site that answered, when the Worker does", async () => {
  const fetch = vi.fn<Fetch>(() =>
    Promise.resolve(
      Response.json(siteConfig, {
        headers: { [SITE_VERSION_HEADER]: "a1b2c3" },
      }),
    ),
  );

  expect(await loadSiteConfig({ fetch })).toEqual({
    ...siteConfig,
    siteVersion: "a1b2c3",
  });
});

test("names no version when the Worker does not", async () => {
  const loaded = await loadSiteConfig({ fetch: answering(siteConfig) });

  expect(loaded).not.toHaveProperty("siteVersion");
});

test.each([
  ["cannot be reached", unreachable()],
  ["answers an error", answeringText("Worker threw exception", 500)],
  ["answers something else", answering({ contactName: "Sam" })],
  [
    "answers an address that is not one",
    answering({ contactName: "Sam", homeServerUrl: "tv-home" }),
  ],
])("is null when the Worker %s", async (_what, fetch) => {
  expect(await loadSiteConfig({ fetch })).toBeNull();
});

describe("reloading for a newer site", () => {
  const reload = vi.fn();
  beforeEach(() => {
    sessionStorage.clear();
    reload.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  test("a page that had nothing on finds so once, after it loads again", () => {
    reloadSite({ nothingOn: true }, reload);

    expect(reload).toHaveBeenCalledOnce();

    expect(reloadedWithNothingOn()).toBe(true);
    expect(reloadedWithNothingOn()).toBe(false);
  });

  test("a page that was shut out loads again as a new one", () => {
    reloadSite({ nothingOn: false }, reload);

    expect(reload).toHaveBeenCalledOnce();

    expect(reloadedWithNothingOn()).toBe(false);
  });

  test("a tab that refuses storage loads again as a new one", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Refused", "QuotaExceededError");
    });

    reloadSite({ nothingOn: true }, reload);

    expect(reload).toHaveBeenCalledOnce();
    expect(reloadedWithNothingOn()).toBe(false);
  });
});
