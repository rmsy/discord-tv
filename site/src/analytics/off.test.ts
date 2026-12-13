import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createUsage, startAnalytics, track } from ".";
import { CONFIG } from "./testing";

// The real Firebase SDK, with every way out of the page watched: a build
// with no config, as in development, CI and the end to end tests, sends
// Google nothing. The second test shows the watch would see it if it did.

const GOOGLE = /google|gstatic|firebase/;

let fetched: string[];
let beaconed: string[];
let opened: string[];

beforeEach(() => {
  fetched = [];
  beaconed = [];
  opened = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      fetched.push(input instanceof Request ? input.url : String(input));
      return Promise.reject(new TypeError("Failed to fetch"));
    }),
  );
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: vi.fn((url: string) => {
      beaconed.push(url);
      return true;
    }),
  });
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(function (
    _method: string,
    url: string | URL,
  ) {
    opened.push(String(url));
  });
  // The SDK says when it cannot reach Google.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "sendBeacon");
});

const scripts = () =>
  [...document.querySelectorAll("script")].map((script) => script.src);
const toGoogle = () =>
  [...fetched, ...beaconed, ...opened, ...scripts()].filter((url) =>
    GOOGLE.test(url),
  );

it("starts nothing and sends Google nothing without a config", async () => {
  expect(startAnalytics()).toBe(false);
  track("channel_tuned", { channel: "7.1" });
  track("unmuted");
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(toGoogle()).toEqual([]);
  expect(fetched).toEqual([]);
  expect("dataLayer" in window).toBe(false);
});

it("reaches Google with a config, as the watch above would see", async () => {
  const usage = createUsage(JSON.stringify(CONFIG), () => ({
    href: "https://tv.example/",
    referrer: "",
  }));
  expect(usage.start()).toBe(true);
  usage.track("unmuted");

  await vi.waitFor(() => {
    expect(scripts().join()).toContain("googletagmanager.com");
  });
  expect(fetched.join()).toContain("firebase.googleapis.com");
});
