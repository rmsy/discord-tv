import { logoUrl, type ChannelNumber } from "@discord-tv/shared";
import {
  HOUR,
  MINUTE,
  NOW,
  sessionId,
  siteConfig,
  viewers,
} from "@discord-tv/shared/fixtures";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserMemory,
  createHomeServerClient,
  loadSiteConfig,
  reloadedWithNothingOn,
  reloadSite,
} from "../api";
import { startAnalytics, track } from "../analytics";
import { IDLE_MS as CONTROLS_IDLE_MS } from "../player/useIdle";
import { HANDOFF } from "../states/motion";
import { stubAnimate } from "../states/testing";
import { createVideoEngine } from "../video";
import { PlayerPage } from "./PlayerPage";
import {
  fakeEngine,
  fakeServer,
  GRACE_MS,
  IDLE_MS,
  pass,
  PASSCODE,
  settle,
  type FakeEngine,
  type FakeServer,
} from "./testing";
import type { Player } from "./usePlayer";
import { useShortcuts } from "./useShortcuts";
import { useTracks } from "./useTracks";

// The page with the home server and the video engine stood in for: every
// screen is the real one, and so are the heartbeat and what the browser
// remembers.

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  loadSiteConfig: vi.fn(),
  createHomeServerClient: vi.fn(),
  reloadSite: vi.fn(),
  reloadedWithNothingOn: vi.fn(() => false),
}));
// Analytics as the page drives it: what Firebase is handed is the analytics
// module's own tests' business.
vi.mock("../analytics", async (original) => ({
  ...(await original<typeof import("../analytics")>()),
  startAnalytics: vi.fn(() => true),
  track: vi.fn(),
}));
vi.mock("../video", () => ({
  createVideoEngine: vi.fn(),
  Picture: () => <div data-testid="picture" />,
}));
// The two hooks other tickets fill. Here they pass the page through, as
// their stubs do, unless a test says otherwise.
vi.mock("./useShortcuts", () => ({
  useShortcuts: vi.fn((player: Player) => player),
}));
vi.mock("./useTracks", () => ({
  useTracks: vi.fn((player: Player) => player),
}));
// The viewer is in Chicago, where the fixtures are set.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

let server: FakeServer;
let video: FakeEngine;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("TZ", "America/Chicago");
  localStorage.clear();
  history.replaceState(null, "", `/?passcode=${encodeURIComponent(PASSCODE)}`);
  server = fakeServer();
  video = fakeEngine();
  vi.mocked(loadSiteConfig).mockResolvedValue(siteConfig);
  vi.mocked(createHomeServerClient).mockImplementation(() => server.client);
  vi.mocked(createVideoEngine).mockImplementation(() => video.engine);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.mocked(useShortcuts).mockImplementation((player) => player);
  vi.mocked(useTracks).mockImplementation((player) => player);
});

/** Opens the link. The page has asked for its first channel when this returns. */
async function open() {
  const page = render(<PlayerPage touch={false} />);
  await settle();
  return page;
}

/** Opens the link and waits for the first picture. */
async function watching(channel?: ChannelNumber) {
  if (channel) browserMemory().remember({ lastChannel: channel });
  const page = await open();
  await server.answers();
  await video.plays();
  return page;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
/** Picks a channel while the tuning screen covers the page, as a key will. */
const picks = async (channel: ChannelNumber) => {
  act(() => vi.mocked(useShortcuts).mock.lastCall?.[0].actions.tune(channel));
  await settle();
};
/** A channel's row in the drawer or a menu. Its name starts with the number. */
const row = (number: string) => new RegExp(`^${number.replace(".", "\\.")} `);
const tuningLine = () => screen.queryByText(/^Tuning/);
const loaded = () => video.engine.load.mock.calls.map(([source]) => source.url);
const streamOf = (channel: string) =>
  `${siteConfig.homeServerUrl}/hls/${channel}/index.m3u8`;
/** The channel that is on, as the bottom of the screen names it. */
const title = () => screen.queryByRole("heading", { level: 1 });
/**
 * The channel that is on, as "Live 7.1 WDTV" names it. Hours on, when the
 * fake's programmes have ended, there is no title.
 */
const onAir = () =>
  screen.queryByText(
    (_, element) =>
      element?.tagName === "P" && /^Live\s*\S/.test(element.textContent ?? ""),
  );
const offline = () =>
  screen.getByRole("heading", { name: "The TV is off right now" });
const unavailable = (number: string) =>
  screen.getByRole("dialog", { name: `${number} isn't available right now` });
const controls = () =>
  document.querySelector("[data-controls]")?.getAttribute("data-controls");

describe("opening the link", () => {
  it("goes straight to the last channel watched", async () => {
    browserMemory().remember({ lastChannel: "9.1" });
    await open();

    expect(createHomeServerClient).toHaveBeenCalledWith({
      homeServerUrl: siteConfig.homeServerUrl,
      passcode: PASSCODE,
    });
    expect(createVideoEngine).toHaveBeenCalledWith({ passcode: PASSCODE });
    expect(server.client.watch.mock.calls).toHaveLength(1);
    expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
    expect(tuningLine()).toHaveTextContent("Tuning WCGO, Trivia Night Live");

    await server.answers();
    expect(loaded()).toEqual([streamOf("9.1")]);
    await video.plays();
    expect(tuningLine()).toBeNull();
    expect(title()).toHaveTextContent("Trivia Night Live");
  });

  it("draws each channel's logo from the home server, with the passcode", async () => {
    browserMemory().remember({ lastChannel: "9.1" });
    const { container } = await open();
    // On the tuning screen, above the number.
    const logo = container.querySelector("[data-logo] img");
    expect(logo).toHaveAttribute(
      "src",
      logoUrl(siteConfig.homeServerUrl, "wcgo", PASSCODE),
    );
  });

  it("opens on the first channel in the list on a first visit", async () => {
    await open();
    expect(server.asked[0]?.request).toEqual({ channel: "5.1" });
  });

  it("opens on the first channel when the last one is no longer listed", async () => {
    browserMemory().remember({ lastChannel: "99.9" });
    await open();
    expect(server.tuning()).toBe("5.1");
  });

  it("draws nothing until the home server has answered", () => {
    const { container } = render(<PlayerPage touch={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the tuning screen until the picture moves, and not for ever", async () => {
    await open();
    await server.answers();
    expect(tuningLine()).toBeVisible();

    await pass(10_000);
    expect(tuningLine()).toBeNull();
  });

  it("shows a picture the browser will not start, and starts it on a press", async () => {
    await open();
    await server.answers();
    video.holds();
    expect(tuningLine()).toBeNull();

    fireEvent.click(document.body);
    expect(video.engine.resume).toHaveBeenCalled();
  });

  it("offers Play over a stopped picture, until it plays again", async () => {
    await watching();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    expect(screen.getByText("Live")).toBeVisible();

    // A pause the engine is about to undo, as on the way out of an iPhone's
    // full screen, is over before a button could be pressed.
    video.pauses();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    expect(screen.getByText("Live")).toBeVisible();

    // As closing its picture in picture window leaves it.
    video.holds();
    expect(screen.getByText("Paused")).toBeVisible();
    await press("Play");
    expect(video.engine.resume).toHaveBeenCalled();

    await video.plays();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    expect(screen.getByText("Live")).toBeVisible();
  });
});

describe("sound", () => {
  it("starts muted with the unmute pill, at the volume the browser remembers", async () => {
    browserMemory().remember({ volume: 0.4 });
    await watching();
    // Before any sound, so the first sound is already at that volume.
    expect(video.engine.setVolume).toHaveBeenCalledWith(0.4);
    expect(screen.queryByRole("slider")).toBeNull();

    await press("Click to unmute");
    expect(video.engine.setMuted).toHaveBeenCalledWith(false);
    expect(screen.getByRole("slider", { name: "Volume" })).toHaveValue("40");
    expect(button("Mute")).toBeVisible();
  });

  it("sets the volume and keeps it in the browser", async () => {
    await watching();
    await press("Click to unmute");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "65" } });

    expect(video.engine.setVolume).toHaveBeenLastCalledWith(0.65);
    expect(browserMemory().remembered().volume).toBe(0.65);
    expect(screen.getByRole("slider")).toHaveValue("65");
    // The keyboard's Up and Down are left on.
    expect(vi.mocked(useShortcuts).mock.lastCall?.[1]).toEqual({
      canSetVolume: true,
    });
  });

  it("draws Mute without the slider, and keeps Up and Down off, where the browser keeps the volume to itself", async () => {
    // As Safari on an iPad before iPadOS 26 answers: every video is
    // volume-locked. The picture here is not a video.
    const locked = vi
      .spyOn(HTMLVideoElement.prototype, "matches")
      .mockImplementation((selector) => selector === ":volume-locked");
    try {
      await watching();
      await press("Click to unmute");
      expect(button("Mute")).toBeVisible();
      expect(screen.queryByRole("slider")).toBeNull();
      // Nor do Up and Down change it.
      expect(vi.mocked(useShortcuts).mock.lastCall?.[1]).toEqual({
        canSetVolume: false,
      });
    } finally {
      locked.mockRestore();
    }
  });

  it("passes full screen and picture in picture to the engine", async () => {
    await watching();
    await press("Full screen");
    await press("Picture in picture");
    expect(video.engine.toggleFullScreen).toHaveBeenCalledOnce();
    expect(video.engine.togglePictureInPicture).toHaveBeenCalledOnce();
  });

  it("tells the controls what the browser does with the picture", async () => {
    await watching();
    video.presents({ fullScreen: true, canPictureInPicture: false });
    expect(
      screen.getByRole("button", { name: "Exit full screen" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Picture in picture" }),
    ).toBeNull();
  });
});

describe("changing channel", () => {
  const ways = {
    "the drawer": async () => {
      await press("Channels");
      await press(row("9.1"));
    },
    "the guide": async () => {
      await press("Guide");
      await press(/^Listed on 9\.1, /);
    },
    "the who is watching menu": async () => {
      server.pushes({ viewers: { "7.1": 2, "9.1": 1 } });
      await press("3 watching");
      await press(row("9.1"));
    },
  };

  it.each(Object.entries(ways))(
    "from %s shows the tuning screen, then the handoff",
    async (_from, choose) => {
      const animations = stubAnimate();
      try {
        await watching("7.1");
        animations.played.length = 0;
        await choose();

        expect(tuningLine()).toHaveTextContent(
          "Tuning WCGO, Trivia Night Live",
        );
        expect(server.asked[0]?.request).toEqual({
          channel: "9.1",
          sessionId,
        });
        // Whatever it was chosen from is put away.
        expect(screen.queryByRole("dialog")).toBeNull();
        // Quiet while it waits, and nothing has settled in yet.
        expect(video.engine.stop).toHaveBeenCalled();
        expect(animations.played).toEqual([]);

        await server.answers();
        expect(loaded().at(-1)).toBe(streamOf("9.1"));
        expect(animations.played).toEqual([]);

        await video.plays();
        const [settling, fading] = animations.played;
        expect(settling?.keyframes).toBe(HANDOFF.picture.keyframes);
        expect(settling?.element).toContainElement(
          screen.getByTestId("picture"),
        );
        expect(fading?.keyframes).toBe(HANDOFF.text.keyframes);
        act(() => fading?.finish());
        expect(tuningLine()).toBeNull();
        expect(browserMemory().remembered().lastChannel).toBe("9.1");
      } finally {
        animations.restore();
      }
    },
  );

  it("hangs up on the earlier channel when another is picked", async () => {
    await watching("7.1");
    await press("Channels");
    await press(row("9.1"));
    const [first] = server.asked;

    // The tuning screen covers the page, so this is the keyboard's doing.
    const { actions } = vi.mocked(useShortcuts).mock.lastCall?.[0] ?? {};
    act(() => actions?.tune("11.1"));
    await settle();

    expect(first?.signal?.aborted).toBe(true);
    expect(tuningLine()).toHaveTextContent("Tuning WPBT, Lake Country");
    expect(server.asked.at(-1)?.request.channel).toBe("11.1");
  });

  it("does not ask for the channel that is already on", async () => {
    await watching("7.1");
    await press("Channels");
    await press(row("7.1"));

    expect(server.client.watch).toHaveBeenCalledOnce();
    expect(tuningLine()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the controls away until the picture has settled", async () => {
    await watching("7.1");
    await pass(HANDOFF.picture.duration);
    expect(controls()).toBe("shown");

    await press("Channels");
    await press(row("9.1"));
    // Moving the mouse while it tunes does not bring them back.
    fireEvent.pointerMove(document.body, { screenX: 5, pointerType: "mouse" });
    await server.answers();
    await video.plays();
    expect(controls()).toBe("hidden");
    // Nor does focus going back to where it was, as the tuning screen leaves.
    act(() => button("Channels").focus());
    expect(controls()).toBe("hidden");

    await pass(HANDOFF.picture.duration);
    expect(controls()).toBe("shown");
    // Then they fade as they always do, the unmute pill with them.
    await pass(CONTROLS_IDLE_MS);
    expect(controls()).toBe("hidden");
  });
});

describe("a home server that will not let the page in", () => {
  it("shows the private screen when the passcode is refused", async () => {
    server.down = { kind: "private" };
    await open();

    expect(screen.getByText("Sorry, Discord TV is private.")).toBeVisible();
    expect(server.client.watch).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the private screen without asking when the link has no passcode", async () => {
    history.replaceState(null, "", "/");
    await open();

    expect(screen.getByText("Sorry, Discord TV is private.")).toBeVisible();
    expect(loadSiteConfig).not.toHaveBeenCalled();
    expect(createVideoEngine).not.toHaveBeenCalled();
  });

  it("uses the passcode kept from an earlier link", async () => {
    await open();
    history.replaceState(null, "", "/");
    vi.mocked(createHomeServerClient).mockClear();
    await open();

    expect(createHomeServerClient).toHaveBeenCalledWith(
      expect.objectContaining({ passcode: PASSCODE }),
    );
  });

  it("shows the private screen when the passcode stops working", async () => {
    await watching("7.1");
    await video.stops("unauthorized");

    expect(screen.getByText("Sorry, Discord TV is private.")).toBeVisible();
  });
});

describe("a home server that cannot be reached", () => {
  it("shows the offline screen, and Check now tries again", async () => {
    server.down = { kind: "offline" };
    await open();

    expect(offline()).toBeVisible();
    expect(
      screen.getByText(
        "It should be back soon. Feel free to reach out to Isaac.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Last checked 8:52 PM")).toBeVisible();
    expect(server.client.channels).toHaveBeenCalledOnce();

    vi.setSystemTime(NOW + 2 * MINUTE);
    await press("Check now");
    expect(server.client.channels).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Last checked 8:54 PM")).toBeVisible();

    // Back: the page carries on as if it had just been opened.
    server.down = null;
    await press("Check now");
    expect(tuningLine()).toBeVisible();
    expect(server.tuning()).toBe("5.1");
  });

  it("checks again by itself every half minute", async () => {
    server.down = { kind: "offline" };
    await open();
    await pass(30_000);
    expect(server.client.channels).toHaveBeenCalledTimes(2);

    server.down = null;
    await pass(30_000);
    expect(server.tuning()).toBe("5.1");
  });

  it("names nobody in particular when the site's own settings cannot be read", async () => {
    vi.mocked(loadSiteConfig).mockResolvedValue(null);
    await open();

    expect(
      screen.getByText(/reach out to whoever sent you the link\./),
    ).toBeVisible();

    vi.mocked(loadSiteConfig).mockResolvedValue(siteConfig);
    await press("Check now");
    expect(server.tuning()).toBe("5.1");
  });

  it("shows the offline screen when a channel is asked for and nothing answers", async () => {
    await open();
    server.down = { kind: "offline" };
    await server.fails({ kind: "offline" });

    expect(offline()).toBeVisible();
  });

  it("keeps the channel that is on when one request for another gets no answer", async () => {
    await watching("7.1");
    await press("Channels");
    await press(row("9.1"));
    await server.fails({ kind: "offline" });

    // The home server is there when asked, so it is that channel's trouble.
    expect(unavailable("9.1")).toBeVisible();
    expect(button("Stay on 7.1")).toBeVisible();
    expect(loaded().at(-1)).toBe(streamOf("7.1"));
  });

  it("asks whether the server is there when the picture cannot be fetched", async () => {
    await watching("7.1");
    server.down = { kind: "offline" };
    await video.stops("unreachable");

    expect(offline()).toBeVisible();
    expect(server.client.watch).toHaveBeenCalledOnce();
  });

  it("asks when the event stream drops while nothing is on", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await press("Stop");
    server.down = { kind: "offline" };
    server.dropsEvents();
    await settle();

    expect(offline()).toBeVisible();
  });
});

describe("a channel that cannot be tuned", () => {
  /** On 7.1 with friends about, and asking for 9.1. */
  async function asks() {
    await watching("7.1");
    server.pushes({ viewers });
    await press("Channels");
    await press(row("9.1"));
  }

  it("shows channel unavailable, with both channels on its buttons, when every tuner is busy", async () => {
    await asks();
    await server.refuses({
      error: "all_tuners_busy",
      joinable: ["5.1", "7.1", "11.1"],
    });

    const prompt = within(unavailable("9.1"));
    expect(
      prompt.getByText("You can join a channel that is already on."),
    ).toBeVisible();
    expect(prompt.getByRole("button", { name: "Stay on 7.1" })).toBeVisible();
    expect(prompt.getByRole("button", { name: "Try 9.1 again" })).toBeVisible();
    expect(prompt.getByRole("button", { name: row("7.1") })).toHaveTextContent(
      "3 watching, you are here",
    );
    // What was on comes back under the prompt.
    expect(loaded().at(-1)).toBe(streamOf("7.1"));

    await press("Stay on 7.1");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.client.watch).toHaveBeenCalledTimes(2);
  });

  it("joins a channel that is on from the prompt", async () => {
    await asks();
    await server.refuses({ error: "all_tuners_busy", joinable: ["5.1"] });
    await press(row("5.1"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.tuning()).toBe("5.1");
  });

  it.each(["no_signal", "tune_failed"] as const)(
    "shows its state for %s",
    async (error) => {
      await asks();
      await server.refuses({ error });

      const prompt = within(unavailable("9.1"));
      expect(prompt.getByRole("button", { name: "Stay on 7.1" })).toBeVisible();
      expect(prompt.queryByText(/You can join/)).toBeNull();

      await press("Try 9.1 again");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(tuningLine()).toHaveTextContent("Tuning WCGO");
      expect(server.asked[0]?.request).toEqual({ channel: "9.1", sessionId });
    },
  );

  it("offers the channels or another try when nothing is on to stay on", async () => {
    await open();
    await server.refuses({ error: "no_signal" });

    const prompt = within(unavailable("5.1"));
    expect(prompt.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(prompt.queryByRole("button", { name: /^Stay on/ })).toBeNull();

    fireEvent.click(prompt.getByRole("button", { name: "Channels" }));
    await settle();
    expect(
      screen.queryByRole("dialog", { name: /isn't available/ }),
    ).toBeNull();
    expect(button(row("9.1"))).toBeVisible();
  });

  it("says the same for any other refusal", async () => {
    await asks();
    await server.refuses({ error: "unknown_channel" });

    expect(unavailable("9.1")).toBeVisible();
    // The list it was chosen from is out of date.
    expect(server.client.channels).toHaveBeenCalledTimes(2);
  });
});

describe("a picture that stops by itself", () => {
  it("asks for the channel again after a moment", async () => {
    await watching("7.1");
    await video.stops("ended");

    expect(tuningLine()).toHaveTextContent("Tuning WDTV");
    expect(server.client.watch).toHaveBeenCalledOnce();
    await pass(3000);
    expect(server.asked[0]?.request).toEqual({ channel: "7.1", sessionId });

    await server.answers();
    await video.plays();
    expect(tuningLine()).toBeNull();
  });

  it("gives up when the channel keeps stopping", async () => {
    await watching("7.1");
    for (let again = 0; again < 2; again += 1) {
      await video.stops("ended");
      await pass(3000);
      await server.answers();
      await video.plays();
    }
    await video.stops("ended");

    expect(unavailable("7.1")).toBeVisible();
    expect(button("Try again")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Stay on/ })).toBeNull();
    expect(server.client.watch).toHaveBeenCalledTimes(3);
    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
  });

  it("says so, with nothing on, when it cannot be had again", async () => {
    await watching("7.1");
    await video.stops("ended");
    await pass(3000);
    await server.refuses({ error: "tune_failed" });

    expect(unavailable("7.1")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Stay on/ })).toBeNull();
    // The picture that stopped is not put back.
    expect(loaded()).toEqual([streamOf("7.1")]);
    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
  });

  it("does not take a picture that never moved for one that played", async () => {
    await watching("7.1");
    for (let again = 0; again < 2; again += 1) {
      await video.stops("ended");
      await pass(3000);
      await server.answers();
      // The tuning screen stops waiting, and the stream fails a while later.
      await pass(MINUTE + 10_000);
    }
    await video.stops("ended");

    expect(unavailable("7.1")).toBeVisible();
  });

  it("asks for it again when the viewer goes to another channel and straight back", async () => {
    await watching("7.1");
    await video.stops("ended");
    await picks("9.1");
    await picks("7.1");

    // What was loaded has stopped, so it is not put back as it was.
    expect(server.asked.at(-1)?.request.channel).toBe("7.1");
    expect(loaded()).toEqual([streamOf("7.1")]);
  });

  it("starts counting again once a picture has played for a minute", async () => {
    await watching("7.1");
    for (let again = 0; again < 4; again += 1) {
      await video.stops("media");
      await pass(3000);
      await server.answers();
      await video.plays();
      await pass(MINUTE);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks again at once when the home server has lost the session", async () => {
    await watching("7.1");
    server.session = false;
    await pass(10_000);
    // A timer made while the test's clock is moving lands a millisecond on.
    await pass(1);

    expect(tuningLine()).toHaveTextContent("Tuning WDTV");
    // The server makes a new session for an id it no longer knows.
    expect(server.asked[0]?.request.channel).toBe("7.1");
  });
});

describe("Still watching?", () => {
  const asking = () =>
    screen.queryByRole("dialog", { name: "Still watching?" });

  it("appears after 2 hours without interaction", async () => {
    await watching("7.1");
    await pass(IDLE_MS - 1000);
    expect(asking()).toBeNull();

    await pass(1000);
    expect(asking()).toBeVisible();
    expect(
      screen.getByText("The stream will stop in 60 seconds."),
    ).toBeVisible();
  });

  it("does not appear while the viewer is still doing things", async () => {
    await watching("7.1");
    await pass(IDLE_MS - MINUTE);
    fireEvent.keyDown(document.body, { key: "Shift" });
    await pass(2 * MINUTE);

    expect(asking()).toBeNull();
  });

  it("carries on with Keep watching", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await press("Keep watching");

    expect(asking()).toBeNull();
    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );
    await pass(2 * MINUTE);
    expect(asking()).toBeNull();
    expect(server.client.leave).not.toHaveBeenCalled();
    expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);

    // And it asks again two hours on.
    await pass(IDLE_MS - 2 * MINUTE);
    expect(asking()).toBeVisible();
  });

  it("leaves the channel with Stop", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    video.engine.stop.mockClear();
    await press("Stop");

    expect(asking()).toBeNull();
    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
    expect(video.engine.stop).toHaveBeenCalled();
    expect(onAir()).toBeNull();
    // Nothing is on, so the channels are offered.
    expect(screen.getByRole("dialog", { name: "Channels" })).toBeVisible();

    // No heartbeat keeps a session that is over.
    server.client.heartbeat.mockClear();
    await pass(MINUTE);
    expect(server.client.heartbeat).not.toHaveBeenCalled();

    // A channel picked from there starts a session of its own.
    await press(row("9.1"));
    expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
  });

  it("keeps its moment when the page asks again by itself", async () => {
    const asksAt = NOW + IDLE_MS;
    await watching("7.1");
    await pass(HOUR);
    await video.stops("ended");
    await pass(3000);

    expect(server.asked[0]?.request).toEqual({
      channel: "7.1",
      sessionId,
      retry: { asksInMs: asksAt - Date.now() },
    });
    await server.answers();
    await video.plays();
    await pass(asksAt - Date.now() - 1000);
    expect(asking()).toBeNull();
    await pass(1000);
    expect(asking()).toBeVisible();
  });

  it("stays up while the page asks again by itself, and still stops on time", async () => {
    const stopsAt = NOW + IDLE_MS + GRACE_MS;
    await watching("7.1");
    await pass(IDLE_MS + 10_000);
    await video.stops("ended");
    expect(asking()).toBeVisible();

    await pass(3000);
    expect(server.asked[0]?.request.retry).toEqual({ asksInMs: -13_000 });
    await server.answers();
    await video.plays();
    expect(asking()).toBeVisible();

    await pass(stopsAt - Date.now());
    expect(asking()).toBeNull();
    expect(onAir()).toBeNull();
    expect(server.client.leave).toHaveBeenCalled();
  });

  it("counts Keep watching while the page asks again", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await video.stops("ended");
    await press("Keep watching");
    await pass(3000);

    expect(asking()).toBeNull();
    expect(server.asked[0]?.request).toEqual({ channel: "7.1", sessionId });
  });

  it("counts Keep watching pressed while the channel is being asked for again", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await video.stops("ended");
    await pass(3000);
    expect(server.asked[0]?.request.retry).toBeDefined();
    await press("Keep watching");
    await server.answers();
    await video.plays();

    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );
    await pass(2 * MINUTE);
    expect(asking()).toBeNull();
    expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);
  });

  it.each([
    ["the heartbeat had not reported", -1],
    ["while the page waits to ask again", 1000],
    ["while the channel is being asked for again", 3000],
  ])(
    "counts interaction %s when the page asks again by itself",
    async (_, movesAt) => {
      const asksAt = NOW + IDLE_MS;
      const moves = () => fireEvent.pointerMove(document.body);
      await watching("7.1");
      // Just after a heartbeat, so the next is 10 seconds off.
      await pass(IDLE_MS - 25_000);
      if (movesAt < 0) moves();
      await video.stops("ended");
      if (movesAt >= 0) {
        await pass(movesAt);
        moves();
      }
      await pass(3000 - Math.max(movesAt, 0));

      expect(server.asked[0]?.request.retry).toEqual({
        asksInMs: asksAt - Date.now(),
      });
      await server.answers();
      await video.plays();
      // The first heartbeat reports it at once, so the idle time starts again.
      expect(server.client.heartbeat).toHaveBeenLastCalledWith(
        { sessionId, interacted: true },
        expect.anything(),
      );
      await pass(2 * MINUTE);
      expect(asking()).toBeNull();
      expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);
    },
  );

  it("counts interaction the home server lost with the session", async () => {
    await watching("7.1");
    await pass(IDLE_MS - 25_000);
    fireEvent.pointerMove(document.body);
    server.session = false;
    await pass(10_000);
    // A timer made while the test's clock is moving lands a millisecond on.
    await pass(1);
    // The heartbeat that carried it was the one the server did not know.
    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );

    expect(server.asked[0]?.request.retry).toBeDefined();
    server.client.heartbeat.mockClear();
    await server.answers();
    await video.plays();
    // The first heartbeat reports it at once, so the idle time starts again.
    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );
    await pass(2 * MINUTE);
    expect(asking()).toBeNull();
    expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);
  });

  it("leaves the channel when the home server let the session go first", async () => {
    const stopsAt = NOW + IDLE_MS + GRACE_MS;
    await watching("7.1");
    // A heartbeat is due in a millisecond, and its answer is slow.
    await pass(IDLE_MS - 10_001);
    const answer = server.client.heartbeat.getMockImplementation()!;
    let answers!: () => void;
    server.client.heartbeat.mockImplementationOnce(
      (request, options) =>
        new Promise(
          (resolve) => (answers = () => resolve(answer(request, options))),
        ),
    );
    fireEvent.pointerMove(document.body);
    await pass(1);
    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );

    // It comes after the home server let go.
    vi.setSystemTime(stopsAt + 1000);
    answers();
    await settle();

    expect(onAir()).toBeNull();
    // The home server has let go already, so it is not told.
    expect(server.client.leave).not.toHaveBeenCalled();
    await pass(MINUTE);
    expect(server.client.watch).toHaveBeenCalledOnce();
  });

  it("counts only Keep watching while it shows and the page asks again", async () => {
    const stopsAt = NOW + IDLE_MS + GRACE_MS;
    await watching("7.1");
    await pass(IDLE_MS + 10_000);
    await video.stops("ended");
    fireEvent.pointerMove(document.body);
    await pass(3000);
    fireEvent.pointerMove(document.body);
    server.client.heartbeat.mockClear();
    await server.answers();
    await video.plays();

    expect(server.client.heartbeat).not.toHaveBeenCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );
    expect(asking()).toBeVisible();
    await pass(stopsAt - Date.now());
    expect(onAir()).toBeNull();
  });

  it("starts again from a channel the viewer picks", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await picks("9.1");
    await server.answers();

    expect(asking()).toBeNull();
    await pass(IDLE_MS - 1000);
    expect(asking()).toBeNull();
  });

  const stopsAt = NOW + IDLE_MS + GRACE_MS;
  /** On 7.1, picks 9.1 with 5 seconds left on the prompt, and says when. */
  async function picksWithSecondsLeft() {
    await watching("7.1");
    await pass(stopsAt - Date.now() - 5000);
    const pickedAt = Date.now();
    await picks("9.1");
    return pickedAt;
  }

  it("plays a channel picked with seconds left, past the moment it would have stopped", async () => {
    await picksWithSecondsLeft();

    // The pick answers the prompt, as Keep watching does.
    expect(asking()).toBeNull();
    expect(server.client.heartbeat).toHaveBeenLastCalledWith(
      { sessionId, interacted: true },
      expect.anything(),
    );
    // The channel takes its time to be ready.
    await pass(stopsAt - Date.now() + 5000);
    expect(server.client.leave).not.toHaveBeenCalled();
    expect(server.tuning()).toBe("9.1");

    const answeredAt = Date.now();
    await server.answers();
    await video.plays();
    expect(onAir()).toHaveTextContent(/^Live\s*9\.1 WCGO$/);

    // And it asks again two hours on.
    await pass(answeredAt + IDLE_MS - Date.now() - 1000);
    expect(asking()).toBeNull();
    await pass(1000);
    expect(asking()).toBeVisible();
  });

  it("carries on with the channel that was on when the pick is refused, two hours from the pick", async () => {
    const pickedAt = await picksWithSecondsLeft();
    await server.refuses({ error: "no_signal" });
    await video.plays();
    await press("Stay on 7.1");

    await pass(stopsAt - Date.now() + 5000);
    expect(asking()).toBeNull();
    expect(server.client.leave).not.toHaveBeenCalled();
    expect(loaded().at(-1)).toBe(streamOf("7.1"));
    expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);

    await pass(pickedAt + IDLE_MS - Date.now() - 1000);
    expect(asking()).toBeNull();
    await pass(1000);
    expect(asking()).toBeVisible();
  });

  it("starts afresh from a channel picked after the prompt ran out, before it was put away", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    // The page's timers are late, as in a tab the browser held back.
    vi.setSystemTime(stopsAt + 1000);
    await picks("9.1");

    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
    expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
    await server.answers();
    await video.plays();
    expect(onAir()).toHaveTextContent(/^Live\s*9\.1 WCGO$/);
  });

  /** The server hears every heartbeat, and the page cannot read one answer. */
  function unreadable() {
    const answer = server.client.heartbeat.getMockImplementation()!;
    server.client.heartbeat.mockImplementation(async (request, options) => {
      const outcome = await answer(request, options);
      return outcome.ok ? { ok: false, failure: { kind: "offline" } } : outcome;
    });
  }

  it("stays stopped when the home server drops a page that cannot read its heartbeat answers", async () => {
    unreadable();
    await watching("7.1");
    video.engine.stop.mockClear();
    await pass(IDLE_MS + GRACE_MS - 1000);
    // The page never learned when to ask, and plays on.
    expect(asking()).toBeNull();
    expect(video.engine.stop).not.toHaveBeenCalled();

    // The next heartbeat finds the session gone.
    await pass(10_000);
    expect(video.engine.stop).toHaveBeenCalled();
    expect(onAir()).toBeNull();
    expect(tuningLine()).toBeNull();
    expect(screen.getByRole("dialog", { name: "Channels" })).toBeVisible();

    // It does not ask for the channel again by itself.
    await pass(MINUTE);
    expect(server.client.watch).toHaveBeenCalledOnce();
  });

  it("stays stopped when the picture stops on a page that has not read its heartbeat answers for a while", async () => {
    unreadable();
    await watching("7.1");
    await pass(HOUR);
    await video.stops("ended");

    expect(tuningLine()).toBeNull();
    expect(screen.getByRole("dialog", { name: "Channels" })).toBeVisible();
    await pass(MINUTE);
    expect(server.client.watch).toHaveBeenCalledOnce();
    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
  });

  it("asks again when the picture stops on a page that knows when its session stops, though its answers no longer read", async () => {
    await watching("7.1");
    await pass(HOUR);
    unreadable();
    await pass(MINUTE);
    await video.stops("ended");

    expect(tuningLine()).toHaveTextContent("Tuning WDTV");
    await pass(3000);
    expect(server.asked[0]?.request.channel).toBe("7.1");
  });

  it("leaves the channel when nobody answers in 60 seconds", async () => {
    await watching("7.1");
    await pass(IDLE_MS + GRACE_MS - 1000);
    expect(asking()).toBeVisible();
    expect(screen.getByText("The stream will stop in 1 second.")).toBeVisible();

    video.engine.stop.mockClear();
    await pass(1000);
    expect(asking()).toBeNull();
    expect(video.engine.stop).toHaveBeenCalled();
    expect(onAir()).toBeNull();
    expect(tuningLine()).toBeNull();

    // It stays stopped, whatever the next heartbeat would have said.
    await pass(MINUTE);
    expect(server.client.watch).toHaveBeenCalledOnce();
  });
});

describe("a newer site", () => {
  /** `/config` from the build the page runs, and from the next one. */
  const own = { ...siteConfig, siteVersion: "this-build" };
  const next = { ...siteConfig, siteVersion: "next-build" };
  const comesOut = () => vi.mocked(loadSiteConfig).mockResolvedValue(next);

  beforeEach(() => {
    vi.stubEnv("SITE_BUILD", "this-build");
    vi.mocked(loadSiteConfig).mockResolvedValue(own);
  });

  it("finds it when it came out before the page first read /config", async () => {
    comesOut();
    await watching("7.1");
    await pass(IDLE_MS);
    expect(reloadSite).not.toHaveBeenCalled();

    await press("Stop");
    await pass(2 * MINUTE);
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("finds it when it came out while /config could not be read", async () => {
    vi.mocked(loadSiteConfig).mockResolvedValue(null);
    await open();
    comesOut();
    await press("Check now");

    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: false,
      siteVersion: "next-build",
    });
  });

  it("waits while a channel plays, and reloads once the viewer stops it", async () => {
    await watching("7.1");
    comesOut();
    await pass(IDLE_MS);

    // Found within the hour, and not asked for again, but the channel is on.
    expect(loadSiteConfig).toHaveBeenCalledTimes(2);
    expect(reloadSite).not.toHaveBeenCalled();
    expect(onAir()).toHaveTextContent(/^Live\s*7\.1 WDTV$/);

    // Stop opens the channels, and the viewer may be picking one.
    await press("Stop");
    await pass(2 * MINUTE - 10_000);
    expect(reloadSite).not.toHaveBeenCalled();

    await pass(10_000);
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("waits while the viewer uses a menu with nothing on", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await press("Stop");
    comesOut();
    // Looking through the channels the whole hour.
    for (let minute = 0; minute < 60; minute += 1) {
      fireEvent.wheel(screen.getByRole("dialog", { name: "Channels" }));
      await pass(MINUTE);
    }
    expect(reloadSite).not.toHaveBeenCalled();

    // Then left alone.
    await pass(2 * MINUTE);
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("waits while a channel that could not be had says so", async () => {
    await open();
    comesOut();
    await pass(HOUR);
    await server.refuses({ error: "no_signal" });
    await pass(HOUR);
    expect(unavailable("5.1")).toBeVisible();
    expect(reloadSite).not.toHaveBeenCalled();

    fireEvent.click(
      within(unavailable("5.1")).getByRole("button", { name: "Channels" }),
    );
    await pass(2 * MINUTE);
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("comes back with nothing on when the viewer had stopped before the home server went", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await press("Stop");
    server.down = { kind: "offline" };
    server.dropsEvents();
    await settle();
    expect(offline()).toBeVisible();

    comesOut();
    await pass(30_000);
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("reloads when nobody answers Still watching?", async () => {
    await watching("7.1");
    comesOut();
    await pass(IDLE_MS + GRACE_MS);

    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: true,
      siteVersion: "next-build",
    });
  });

  it("waits while a channel is on its way", async () => {
    await open();
    comesOut();
    await pass(HOUR);

    expect(server.tuning()).toBe("5.1");
    expect(reloadSite).not.toHaveBeenCalled();
  });

  it("does not reload as a channel picked after Still watching? ran out starts", async () => {
    await watching("7.1");
    comesOut();
    await pass(IDLE_MS);
    vi.setSystemTime(NOW + IDLE_MS + GRACE_MS + 1000);
    await picks("9.1");

    expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
    expect(reloadSite).not.toHaveBeenCalled();
  });

  it("finds it when the offline screen checks, and reloads there", async () => {
    server.down = { kind: "offline" };
    await open();
    comesOut();
    await pass(30_000);

    // It starts the last channel once the home server is back.
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: false,
      siteVersion: "next-build",
    });
  });

  it("reloads on the private screen", async () => {
    await watching("7.1");
    comesOut();
    await pass(HOUR);
    await video.stops("unauthorized");

    expect(screen.getByText("Sorry, Discord TV is private.")).toBeVisible();
    expect(reloadSite).toHaveBeenCalledExactlyOnceWith({
      nothingOn: false,
      siteVersion: "next-build",
    });
  });

  it.each([
    ["names the build the page runs", () => own],
    ["cannot be read", () => null],
    ["names no version", () => siteConfig],
    [
      "names another, but the page does not know its own build",
      () => {
        vi.stubEnv("SITE_BUILD", undefined);
        return next;
      },
    ],
  ])("carries on as it is when /config %s", async (_what, answer) => {
    server.down = { kind: "offline" };
    await open();
    vi.mocked(loadSiteConfig).mockResolvedValue(answer());
    await pass(HOUR);

    expect(loadSiteConfig).toHaveBeenCalledTimes(1 + 120 + 1);
    expect(reloadSite).not.toHaveBeenCalled();
    expect(offline()).toBeVisible();
  });

  it("comes back with nothing on after a reload with nothing on", async () => {
    vi.mocked(reloadedWithNothingOn).mockReturnValueOnce(true);
    await open();

    expect(server.client.watch).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Channels" })).toBeVisible();

    await press(row("9.1"));
    expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
  });
});

describe("who is watching", () => {
  it("sums the count and follows the event stream", async () => {
    await watching("7.1");
    server.pushes({ viewers });
    expect(button("5 watching")).toBeVisible();

    await press("5 watching");
    const menu = within(
      screen.getByRole("dialog", { name: "Who is watching" }),
    );
    expect(menu.getByRole("button", { name: row("7.1") })).toHaveTextContent(
      "3, with you",
    );

    server.pushes({ viewers: { ...viewers, "7.1": 4, "9.1": 2 } });
    expect(button("8 watching")).toBeVisible();
    expect(menu.getByRole("button", { name: row("7.1") })).toHaveTextContent(
      "4, with you",
    );
    expect(menu.getByRole("button", { name: row("9.1") })).toHaveTextContent(
      "2, join",
    );
  });

  it("dims the rows that cannot be watched, as the event stream says", async () => {
    await watching("7.1");
    server.pushes({ viewers });
    await press("Channels");
    const dimmed = (number: string) =>
      /dimmed/.test(button(row(number)).parentElement?.className ?? "");
    expect(dimmed("9.1")).toBe(false);
    expect(button(row("7.1"))).toHaveTextContent("3 watching");

    server.pushes({
      availability: { anyChannel: false, joinable: ["5.1", "7.1", "11.1"] },
    });
    expect(dimmed("9.1")).toBe(true);
    expect(dimmed("5.1")).toBe(false);
    expect(dimmed("7.1")).toBe(false);

    server.pushes({ availability: { anyChannel: true } });
    expect(dimmed("9.1")).toBe(false);
  });
});

describe("what the browser remembers", () => {
  it("keeps favorites, the last channel and the volume across a reload", async () => {
    const first = await watching("7.1");
    await press("Click to unmute");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "30" } });
    await press("Channels");
    await press("Favorite 11.1");
    await press(row("9.1"));
    await server.answers();
    first.unmount();

    server = fakeServer();
    video = fakeEngine();
    await open();
    expect(server.tuning()).toBe("9.1");
    expect(video.engine.setVolume).toHaveBeenCalledWith(0.3);
    await server.answers();
    await video.plays();

    // With a favorite, the drawer opens on them (D13).
    await press("Channels");
    expect(screen.getByRole("tab", { name: "Favorites" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(button(row("11.1"))).toBeVisible();
    expect(screen.queryByRole("button", { name: row("5.1") })).toBeNull();
  });

  it("opens the drawer on the tab last used", async () => {
    browserMemory().remember({ favorites: ["5.1"] });
    const first = await watching("7.1");
    await press("Channels");
    fireEvent.click(screen.getByRole("tab", { name: "All channels" }));
    first.unmount();

    await watching();
    await press("Channels");
    expect(screen.getByRole("tab", { name: "All channels" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("takes a favorite out again", async () => {
    browserMemory().remember({ favorites: ["5.1", "11.1"] });
    await watching("7.1");
    await press("Channels");
    await press("Favorite 5.1");

    expect(browserMemory().remembered().favorites).toEqual(["11.1"]);
  });
});

describe("the guide", () => {
  it("opens at once on what is on, then shows the day the server answers with", async () => {
    await watching("7.1");
    server.client.guide.mockImplementationOnce(() => new Promise(() => {}));
    await press("Guide");
    // Already known from the channel list.
    expect(button(/^Trivia Night Live, /)).toBeVisible();
    // From the half hour that is going to midnight, on the viewer's clock.
    const midnight = Date.parse("2026-12-08T00:00:00-06:00");
    expect(server.client.guide).toHaveBeenLastCalledWith(
      { from: Date.parse("2026-12-07T20:30:00-06:00"), to: midnight },
      expect.anything(),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Tomorrow" }));
    await settle();
    expect(server.client.guide).toHaveBeenLastCalledWith(
      { from: midnight, to: midnight + 24 * HOUR },
      expect.anything(),
    );
    expect(button(/^Listed on 9\.1, /)).toBeVisible();
  });

  it("keeps the day it has until the next half hour is answered", async () => {
    await watching("7.1");
    await press("Guide");
    server.client.guide.mockImplementation(() => new Promise(() => {}));
    await pass(8 * MINUTE);

    expect(server.client.guide).toHaveBeenCalledTimes(2);
    expect(button(/^Listed on 9\.1, /)).toBeVisible();
  });

  it("moves on with the half hour while it is open", async () => {
    await watching("7.1");
    await press("Guide");
    server.client.guide.mockClear();
    await pass(8 * MINUTE);

    expect(server.client.guide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        from: Date.parse("2026-12-07T21:00:00-06:00"),
      }),
      expect.anything(),
    );
  });
});

describe("what is on now and next", () => {
  it("is asked for again when a programme ends", async () => {
    await watching("7.1");
    expect(title()).toHaveTextContent("Friday Night Football");
    // 5.1's programme ends at 9:00, the first to.
    server.channels = server.channels.map((channel) =>
      channel.number === "7.1" && channel.now
        ? { ...channel, now: { ...channel.now, title: "Postgame Report" } }
        : channel,
    );
    await pass(7 * MINUTE);
    expect(server.client.channels).toHaveBeenCalledOnce();

    await pass(MINUTE);
    expect(server.client.channels).toHaveBeenCalledTimes(2);
    expect(title()).toHaveTextContent("Postgame Report");
  });

  it("moves on to the next programme until it is asked for again", async () => {
    // Half a minute before 5.1's programme ends at 9:00. The list is asked
    // for again no sooner than a minute after it was.
    vi.setSystemTime(NOW + 7.5 * MINUTE);
    await watching("7.1");
    await pass(MINUTE / 2 + 10_000);
    expect(server.client.channels).toHaveBeenCalledOnce();

    await press("Channels");
    expect(button(row("5.1"))).not.toHaveAccessibleName(/City Desk Tonight/);
    await press(row("5.1"));
    expect(tuningLine()).toHaveTextContent("Tuning WKLB, Market Street");
  });
});

describe("leaving", () => {
  it("tells the home server when the page closes", async () => {
    await watching("7.1");
    fireEvent(window, new Event("pagehide"));

    expect(server.client.leaveOnClose).toHaveBeenCalledWith(sessionId);
  });

  it("lets go of everything when the page is taken away", async () => {
    const page = await watching("7.1");
    page.unmount();

    expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
    expect(video.engine.destroy).toHaveBeenCalled();
    server.client.heartbeat.mockClear();
    await pass(MINUTE);
    expect(server.client.heartbeat).not.toHaveBeenCalled();
  });
});

describe("the hooks other tickets fill", () => {
  it("draws what useTracks and useShortcuts give back", async () => {
    vi.mocked(useTracks).mockImplementation((player) => ({
      ...player,
      state:
        player.state?.access === "granted" && player.state.picture
          ? {
              ...player.state,
              picture: {
                ...player.state.picture,
                tracks: {
                  captions: [],
                  audio: [{ id: "0", label: "English", language: "en" }],
                },
                audioTrack: "0",
              },
            }
          : player.state,
    }));
    vi.mocked(useShortcuts).mockImplementation((player) => ({
      ...player,
      state:
        player.state?.access === "granted"
          ? { ...player.state, numberEntry: "23" }
          : player.state,
    }));
    await watching("7.1");

    // The keyboard is given the page with the tracks already in it.
    const given = vi.mocked(useShortcuts).mock.lastCall?.[0].state;
    expect(given?.access === "granted" && given.picture?.audioTrack).toBe("0");
    expect(screen.getByText("23")).toBeVisible();
    await press("Captions");
    expect(button("English")).toBeVisible();
  });

  it("hands both the engine and its state", async () => {
    await watching("7.1");
    expect(vi.mocked(useTracks).mock.lastCall?.[0]).toMatchObject({
      engine: video.engine,
      video: { playback: "playing", muted: true },
    });
  });
});

describe("counting how the page is used", () => {
  const counted = () => vi.mocked(track).mock.calls;
  const actions = () => {
    const given = vi.mocked(useShortcuts).mock.lastCall?.[0];
    if (!given) throw new Error("The page has not drawn");
    return given.actions;
  };
  /** The page is put in the background, or brought back. */
  const shows = (visible: boolean) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (visible ? "visible" : "hidden"),
    });
    fireEvent(document, new Event("visibilitychange"));
  };

  afterEach(() => {
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("starts Analytics once the first picture is on, with the passcode out of the address bar", async () => {
    const addresses: string[] = [];
    vi.mocked(startAnalytics).mockImplementation(() => {
      addresses.push(location.href);
      return true;
    });
    await open();
    await server.answers();
    expect(startAnalytics).not.toHaveBeenCalled();

    await video.plays();
    expect(startAnalytics).toHaveBeenCalled();
    expect(addresses.join()).not.toContain("passcode");
  });

  it("starts Analytics on the private screen, and counts it", async () => {
    history.replaceState(null, "", "/");
    await open();
    expect(startAnalytics).toHaveBeenCalled();
    expect(counted()).toEqual([["private_shown"]]);
  });

  it("counts the offline screen once, however often it checks", async () => {
    server.down = { kind: "offline" };
    await open();
    await pass(MINUTE);
    expect(startAnalytics).toHaveBeenCalled();
    expect(counted()).toEqual([["offline_shown"]]);
  });

  it("counts each channel that comes on, and the seconds it was seen in each stretch", async () => {
    await watching("7.1");
    expect(counted()).toEqual([["channel_tuned", { channel: "7.1" }]]);

    await pass(60_000);
    // A hidden page may never come back, so what was seen counts now.
    shows(false);
    await pass(30_000);
    shows(true);
    await pass(10_000);
    // The picture goes as the next channel is asked for, and that one
    // counts once its picture is on, not as the home server answers.
    await picks("9.1");
    await pass(5_000);
    await server.answers();
    expect(counted()).toHaveLength(3);
    await video.plays();

    expect(counted()).toEqual([
      ["channel_tuned", { channel: "7.1" }],
      ["channel_left", { channel: "7.1", seconds: 60 }],
      ["channel_left", { channel: "7.1", seconds: 10 }],
      ["channel_tuned", { channel: "9.1" }],
    ]);
  });

  it("keeps counting a picture in picture window on a hidden page, from the moment it is hidden", async () => {
    await watching("7.1");
    await pass(20_000);
    video.presents({ pictureInPicture: true });
    shows(false);
    await pass(40_000);
    video.presents({ pictureInPicture: false });
    await pass(30_000);
    shows(true);
    expect(counted()).toEqual([
      ["channel_tuned", { channel: "7.1" }],
      ["picture_in_picture"],
      ["channel_left", { channel: "7.1", seconds: 20 }],
      ["channel_left", { channel: "7.1", seconds: 40 }],
    ]);
  });

  it("does not count a channel whose picture never came on", async () => {
    await open();
    await server.answers();
    await video.stops("ended");
    await pass(3_000);
    await server.refuses({ error: "no_signal" });
    expect(counted().map(([event]) => event)).toEqual(["channel_unavailable"]);
  });

  it("does not count a channel asked for again by itself as a new one", async () => {
    await watching("7.1");
    await video.stops("ended");
    await pass(3_000);
    await server.answers();
    await video.plays();
    expect(counted()).toEqual([["channel_tuned", { channel: "7.1" }]]);
  });

  it("counts the channel as seen until the page closes, or is taken away", async () => {
    await watching("7.1");
    await pass(5_000);
    fireEvent(window, new Event("pagehide"));
    expect(counted()).toContainEqual([
      "channel_left",
      { channel: "7.1", seconds: 5 },
    ]);

    vi.mocked(track).mockClear();
    const page = await watching("7.1");
    await pass(3_000);
    page.unmount();
    expect(counted()).toContainEqual([
      "channel_left",
      { channel: "7.1", seconds: 3 },
    ]);
  });

  it("counts what the viewer does, at the action, so a key counts as a click does", async () => {
    await watching("7.1");
    vi.mocked(track).mockClear();
    await press("Click to unmute");
    act(() => {
      actions().open("guide");
      actions().open("drawer");
      actions().toggleFavorite("11.1");
      actions().toggleFavorite("11.1");
    });

    expect(counted()).toEqual([
      ["unmuted"],
      ["guide_opened"],
      ["channels_opened"],
      ["favorite_changed", { channel: "11.1", change: "added" }],
      ["favorite_changed", { channel: "11.1", change: "removed" }],
    ]);
  });

  it("counts the sound coming on and the picture going full screen or into picture in picture, by the page or the browser", async () => {
    await watching("7.1");
    vi.mocked(track).mockClear();
    // As the browser's own player does them, which the engine reports.
    video.presents({ muted: false });
    video.presents({ fullScreen: true });
    video.presents({ pictureInPicture: true });
    video.presents({ fullScreen: false, pictureInPicture: false, muted: true });
    // Asked for, and not done: the browser could not.
    await press("Full screen");
    await press("Picture in picture");
    act(() => {
      actions().open("guide");
      actions().open("guide");
    });
    expect(counted()).toEqual([
      ["unmuted"],
      ["full_screen"],
      ["picture_in_picture"],
      ["guide_opened"],
    ]);
  });

  it("counts how Still watching? was answered", async () => {
    await watching("7.1");
    await pass(IDLE_MS);
    await press("Keep watching");
    await pass(IDLE_MS);
    await press("Stop");

    const answers = counted().filter(([event]) => event === "still_watching");
    expect(answers).toEqual([
      ["still_watching", { answer: "kept" }],
      ["still_watching", { answer: "stopped" }],
    ]);
    expect(counted()).toContainEqual([
      "channel_left",
      { channel: "7.1", seconds: (2 * IDLE_MS) / 1000 },
    ]);
  });

  it("counts Still watching? left unanswered, once", async () => {
    await watching("7.1");
    await pass(IDLE_MS + GRACE_MS);
    await pass(MINUTE);
    const answers = counted().filter(([event]) => event === "still_watching");
    expect(answers).toEqual([["still_watching", { answer: "unanswered" }]]);
  });

  it("counts a channel that could not be had, with why", async () => {
    await watching("7.1");
    await picks("9.1");
    await server.refuses({ error: "no_signal" });
    expect(counted()).toContainEqual([
      "channel_unavailable",
      { channel: "9.1", reason: "no_signal" },
    ]);
  });
});
