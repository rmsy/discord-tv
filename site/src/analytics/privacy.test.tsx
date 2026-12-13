import { NOW, siteConfig } from "@discord-tv/shared/fixtures";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fakeEngine,
  fakeServer,
  pass,
  settle,
  type FakeEngine,
  type FakeServer,
} from "../pages/testing";

// The live page with Analytics on, as a production build with a config has
// it, and a made-up passcode in the link's query and fragment: none of it
// reaches anything handed to Firebase, whatever the friend does.

await vi.hoisted(async () => {
  const { CONFIG } = await import("./testing");
  vi.stubEnv("FIREBASE_CONFIG", JSON.stringify(CONFIG));
});

vi.mock("firebase/app", () => ({
  initializeApp: vi.fn(() => ({ name: "[DEFAULT]" })),
}));
vi.mock("firebase/analytics", () => ({
  initializeAnalytics: vi.fn(() => ({ app: { name: "[DEFAULT]" } })),
  logEvent: vi.fn(),
  setAnalyticsCollectionEnabled: vi.fn(),
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  loadSiteConfig: vi.fn(),
  createHomeServerClient: vi.fn(),
  reloadSite: vi.fn(),
  reloadedWithNothingOn: vi.fn(() => false),
}));
vi.mock("../video", () => ({
  createVideoEngine: vi.fn(),
  Picture: () => <div data-testid="picture" />,
}));

/** Made up, and in every form a link or a referrer could carry it. */
const SECRET = "Hunter2 & Friends";
const FORMS = [
  SECRET,
  encodeURIComponent(SECRET),
  encodeURIComponent(encodeURIComponent(SECRET)),
  "Hunter2",
];
const LINK = `/?passcode=${encodeURIComponent(SECRET)}#passcode=${encodeURIComponent(SECRET)}`;

let server: FakeServer;
let video: FakeEngine;
let page: typeof import("../pages/PlayerPage");
let app: typeof import("firebase/app");
let analytics: typeof import("firebase/analytics");

beforeEach(async () => {
  // A page of its own for each test, as Analytics starts once a page.
  vi.resetModules();
  page = await import("../pages/PlayerPage");
  app = await import("firebase/app");
  analytics = await import("firebase/analytics");
  const api = await import("../api");
  const { createVideoEngine } = await import("../video");
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  history.replaceState(null, "", LINK);
  // Where the friend came from held it too.
  Object.defineProperty(document, "referrer", {
    configurable: true,
    value: `https://tv.isaacmoore.me${LINK}`,
  });
  server = fakeServer();
  video = fakeEngine();
  vi.mocked(api.loadSiteConfig).mockResolvedValue(siteConfig);
  vi.mocked(api.createHomeServerClient).mockImplementation(() => server.client);
  vi.mocked(createVideoEngine).mockImplementation(() => video.engine);
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, "referrer");
  vi.clearAllMocks();
});

/** Everything handed to Firebase, as one string. */
const handed = () =>
  JSON.stringify(
    [
      app.initializeApp,
      analytics.initializeAnalytics,
      analytics.logEvent,
      analytics.setAnalyticsCollectionEnabled,
    ].map((fn) => vi.mocked(fn).mock.calls),
  );
/** Opens the link, and waits for the first picture. */
const opens = async () => {
  const { PlayerPage } = page;
  render(<PlayerPage touch={false} />);
  await settle();
  await server.answers();
  await video.plays();
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};

it("hands Firebase nothing that holds the passcode or the home server's address", async () => {
  await opens();
  expect(analytics.initializeAnalytics).toHaveBeenCalledOnce();

  // A good deal of use, so that every kind of event is in what is checked.
  await press("Click to unmute");
  video.presents({ fullScreen: true, pictureInPicture: true });
  await press("Guide");
  await press("Channels");
  await press("Favorite 11.1");
  fireEvent.click(screen.getByRole("button", { name: /^9\.1 / }));
  await settle();
  await server.refuses({ error: "no_signal" });
  await pass(60_000);
  act(() => {
    fireEvent(window, new Event("pagehide"));
  });

  const events = vi
    .mocked(analytics.logEvent)
    .mock.calls.map(([, name]) => name);
  expect(events).toEqual(
    expect.arrayContaining([
      "channel_tuned",
      "unmuted",
      "full_screen",
      "picture_in_picture",
      "guide_opened",
      "channels_opened",
      "favorite_changed",
      "channel_unavailable",
      "channel_left",
    ]),
  );
  const all = handed();
  for (const form of FORMS) expect(all).not.toContain(form);
  expect(all).not.toContain(siteConfig.homeServerUrl);
  expect(all).not.toMatch(/https?:\/\/[^"]*[?#]/);
  expect(
    vi.mocked(analytics.initializeAnalytics).mock.calls[0]?.[1]?.config,
  ).toEqual({
    page_location: "http://localhost:3000/",
    page_referrer: "https://tv.isaacmoore.me/",
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
});

it("does not start where the browser cannot keep the passcode, so the address still holds it", async () => {
  const refuse = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("Refused", "SecurityError");
    });
  await opens();
  await press("Click to unmute");
  refuse.mockRestore();

  expect(location.search).toContain("passcode=");
  expect(app.initializeApp).not.toHaveBeenCalled();
  expect(analytics.initializeAnalytics).not.toHaveBeenCalled();
  expect(analytics.logEvent).not.toHaveBeenCalled();
});
