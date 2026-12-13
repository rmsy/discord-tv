import { initializeApp } from "firebase/app";
import {
  initializeAnalytics,
  logEvent,
  setAnalyticsCollectionEnabled,
} from "firebase/analytics";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createUsage, readConfig, startAnalytics, track } from ".";
import { CONFIG } from "./testing";

// What the page hands Firebase. Whether Firebase itself sends anything
// without a config is `off.test.ts`'s, with the real SDK.

vi.mock("firebase/app", () => ({
  initializeApp: vi.fn(() => ({ name: "[DEFAULT]" })),
}));
vi.mock("firebase/analytics", () => ({
  initializeAnalytics: vi.fn(() => ({ app: { name: "[DEFAULT]" } })),
  logEvent: vi.fn(),
  setAnalyticsCollectionEnabled: vi.fn(),
}));

const CONFIG_TEXT = JSON.stringify(CONFIG);
const at =
  (href: string, referrer = "") =>
  () => ({ href, referrer });

afterEach(() => {
  vi.clearAllMocks();
});

/** The gtag config Analytics was started with. */
function gtagConfig() {
  const [, settings] = vi.mocked(initializeAnalytics).mock.lastCall ?? [];
  return settings?.config;
}
const sent = () => vi.mocked(logEvent).mock.calls.map(([, ...rest]) => rest);

describe("without a config", () => {
  it("never starts Firebase, and keeps nothing", () => {
    expect(startAnalytics()).toBe(false);
    track("channel_tuned", { channel: "7.1" });
    expect(startAnalytics()).toBe(false);

    for (const text of [undefined, "", "{}", "not json"]) {
      const usage = createUsage(text);
      usage.track("unmuted");
      expect(usage.start()).toBe(false);
    }
    expect(initializeApp).not.toHaveBeenCalled();
    expect(initializeAnalytics).not.toHaveBeenCalled();
    expect(logEvent).not.toHaveBeenCalled();
  });

  it("takes a config only when every part of it is there", () => {
    expect(readConfig(CONFIG_TEXT)).toEqual(CONFIG);
    expect(readConfig(JSON.stringify({ ...CONFIG, appId: "" }))).toBeNull();
    expect(
      readConfig(JSON.stringify({ ...CONFIG, measurementId: undefined })),
    ).toBeNull();
  });
});

describe("with a config", () => {
  it("starts Firebase with the bare address and no advertising signals", () => {
    const usage = createUsage(
      CONFIG_TEXT,
      at("https://tv.example/?ref=x#a=b", "https://chat.example/c/1?q=1#x"),
    );
    expect(usage.start()).toBe(true);

    expect(initializeApp).toHaveBeenCalledWith(CONFIG);
    expect(gtagConfig()).toEqual({
      page_location: "https://tv.example/",
      page_referrer: "https://chat.example/c/1",
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    expect(setAnalyticsCollectionEnabled).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
  });

  it("leaves the referrer out when there is none", () => {
    createUsage(CONFIG_TEXT, at("https://tv.example/")).start();
    expect(gtagConfig()).not.toHaveProperty("page_referrer");
  });

  it("sends what was counted before it started, then each event as it comes", () => {
    const usage = createUsage(CONFIG_TEXT, at("https://tv.example/"));
    usage.track("channel_tuned", { channel: "7.1" });
    usage.track("unmuted");
    expect(logEvent).not.toHaveBeenCalled();

    usage.start();
    usage.track("guide_opened");
    expect(usage.start()).toBe(true);

    expect(sent()).toEqual([
      ["channel_tuned", { channel: "7.1" }],
      ["unmuted", {}],
      ["guide_opened", {}],
    ]);
    expect(initializeAnalytics).toHaveBeenCalledOnce();
  });

  it("keeps at most 100 events from before it started", () => {
    const usage = createUsage(CONFIG_TEXT, at("https://tv.example/"));
    for (let n = 0; n < 150; n += 1) usage.track("unmuted");
    usage.start();
    expect(logEvent).toHaveBeenCalledTimes(100);
  });

  it("does not start on an address that still holds the passcode", () => {
    for (const href of [
      "https://tv.example/?passcode=open%20sesame",
      "https://tv.example/#passcode=open%20sesame",
    ]) {
      const usage = createUsage(CONFIG_TEXT, at(href));
      usage.track("unmuted");
      expect(usage.start()).toBe(false);
      usage.track("guide_opened");
    }
    expect(initializeApp).not.toHaveBeenCalled();
    expect(initializeAnalytics).not.toHaveBeenCalled();
    expect(logEvent).not.toHaveBeenCalled();
  });

  it("leaves out a passcode in the address the friend came from", () => {
    createUsage(
      CONFIG_TEXT,
      at(
        "https://tv.example/",
        "https://tv.example/passcode=open-sesame/?passcode=open-sesame#passcode=open-sesame",
      ),
    ).start();
    expect(gtagConfig()?.page_referrer).toBe(
      "https://tv.example/passcode=[redacted]",
    );
  });

  it("leaves the page working when Firebase throws", () => {
    vi.mocked(initializeAnalytics).mockImplementationOnce(() => {
      throw new Error("no-app-id");
    });
    const usage = createUsage(CONFIG_TEXT, at("https://tv.example/"));
    expect(usage.start()).toBe(false);
    expect(() => usage.track("unmuted")).not.toThrow();
    expect(logEvent).not.toHaveBeenCalled();

    vi.mocked(logEvent).mockImplementation(() => {
      throw new Error("blocked");
    });
    const other = createUsage(CONFIG_TEXT, at("https://tv.example/"));
    other.start();
    expect(() => other.track("unmuted")).not.toThrow();
    vi.mocked(logEvent).mockReset();
  });
});
