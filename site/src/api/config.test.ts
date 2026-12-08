import { siteConfig } from "@discord-tv/shared/fixtures";
import { expect, test } from "vitest";
import { loadSiteConfig } from "./config";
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
