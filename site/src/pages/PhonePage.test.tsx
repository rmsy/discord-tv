import { logoUrl, type ChannelNumber } from "@discord-tv/shared";
import {
  NOW,
  sessionId,
  siteConfig,
  viewers,
} from "@discord-tv/shared/fixtures";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserMemory, createHomeServerClient, loadSiteConfig } from "../api";
import { App } from "../App";
import { HANDOFF } from "../states/motion";
import { stubAnimate } from "../states/testing";
import { createVideoEngine } from "../video";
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

// The phone page with the home server and the video engine stood in for.
// It is opened through App, on a touch screen of the size each test gives,
// so the rule that chooses the layout and turning the phone are the real
// ones too. Everything the page does is `usePlayer`'s, which the desktop
// page's tests cover in full: these check that the phone's screens reach it.

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  loadSiteConfig: vi.fn(),
  createHomeServerClient: vi.fn(),
}));
vi.mock("../video", () => ({
  createVideoEngine: vi.fn(),
  Picture: () => <div data-testid="picture" />,
}));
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

type Size = readonly [width: number, height: number];
/** An iPhone 14, held upright and turned sideways. */
const UPRIGHT: Size = [390, 844];
const SIDEWAYS: Size = [844, 390];

let server: FakeServer;
let video: FakeEngine;

/** Makes the window a touch screen of this size, as the phone is held now. */
function hold([width, height]: Size) {
  const page = document.documentElement;
  vi.spyOn(page, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(page, "clientHeight", "get").mockReturnValue(height);
  act(() => void window.dispatchEvent(new Event("resize")));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("TZ", "America/Chicago");
  // jsdom has no `matchMedia`. This is a finger.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.mocked(useTracks).mockImplementation((player) => player);
  vi.mocked(useShortcuts).mockImplementation((player) => player);
});

/** Opens the link on a phone held this way. The first channel has been asked for. */
async function open(size: Size) {
  hold(size);
  const page = render(<App />);
  await settle();
  return page;
}

/** Opens the link and waits for the first picture. */
async function watching(size: Size, channel?: ChannelNumber) {
  if (channel) browserMemory().remember({ lastChannel: channel });
  const page = await open(size);
  await server.answers();
  await video.plays();
  return page;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
const dialog = (name: string) => screen.getByRole("dialog", { name });
/** A channel's row in a list. Its name starts with the number. */
const row = (number: string) => new RegExp(`^${number.replace(".", "\\.")} `);
const tuningLine = () => screen.queryByText(/^Tuning/);
const loaded = () => video.engine.load.mock.calls.map(([source]) => source.url);
const streamOf = (channel: string) =>
  `${siteConfig.homeServerUrl}/hls/${channel}/index.m3u8`;
/** The channel that is on, as the page names it. */
const title = () => screen.queryByRole("heading", { level: 1 });
const unavailable = (number: string) =>
  dialog(`${number} isn't available right now`);
const layout = () =>
  document.querySelector("[data-layout]")?.getAttribute("data-layout");

/** Picks a channel from the guide. */
const guidePick = async (number: string) => {
  await press("Guide");
  fireEvent.click(
    within(dialog("Guide")).getByRole("button", { name: row(number) }),
  );
  await settle();
};

/** As ticket 34's `useTracks` will: the tracks from the stream, and the choice into the engine. */
function withTracks() {
  vi.mocked(useTracks).mockImplementation((player) => ({
    ...player,
    state:
      player.state?.access === "granted" && player.state.picture
        ? {
            ...player.state,
            picture: {
              ...player.state.picture,
              tracks: {
                captions: [{ id: "cc1", label: "CC1", language: null }],
                audio: [
                  { id: "0", label: "English", language: "en" },
                  { id: "1", label: "Spanish", language: "es" },
                ],
              },
              audioTrack: "0",
            },
          }
        : player.state,
    actions: {
      ...player.actions,
      setCaptionTrack: (id) => player.engine?.setCaptionTrack(id),
      setAudioTrack: (id) => player.engine?.setAudioTrack(id),
    },
  }));
}

const held = [
  ["upright", UPRIGHT, "phonePortrait"],
  ["sideways", SIDEWAYS, "phoneLandscape"],
] as const;

describe.each(held)("held %s", (way, size, drawn) => {
  /** Picks a channel from a tab of the channels: on the page upright, in the drawer sideways. */
  const fromTab = (tab: string) => async (number: string) => {
    if (way === "sideways") await press("Channels");
    fireEvent.click(screen.getByRole("tab", { name: tab }));
    await press(row(number));
  };

  describe("opening the link", () => {
    it("goes straight to the last channel watched, muted, with Tap to unmute", async () => {
      browserMemory().remember({ lastChannel: "9.1" });
      await open(size);

      expect(layout()).toBe(drawn);
      expect(createVideoEngine).toHaveBeenCalledWith({ passcode: PASSCODE });
      expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
      expect(tuningLine()).toHaveTextContent("Tuning WCGO, Trivia Night Live");

      await server.answers();
      expect(loaded()).toEqual([streamOf("9.1")]);
      await video.plays();
      expect(tuningLine()).toBeNull();
      expect(title()).toHaveTextContent("Trivia Night Live");
      expect(screen.getByTestId("picture")).toBeInTheDocument();

      await press("Tap to unmute");
      expect(video.engine.setMuted).toHaveBeenCalledWith(false);
      expect(
        screen.queryByRole("button", { name: "Tap to unmute" }),
      ).toBeNull();
    });

    it("offers Play over a stopped picture, until it plays again", async () => {
      await watching(size);
      expect(screen.queryByRole("button", { name: "Play" })).toBeNull();

      // As closing its picture in picture window leaves it.
      video.holds();
      expect(screen.getByText("Paused")).toBeVisible();
      await press("Play");
      expect(video.engine.resume).toHaveBeenCalled();

      await video.plays();
      expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
      expect(screen.getByText("Live")).toBeVisible();
    });

    it("draws the logo of the channel that is on, from the home server", async () => {
      await watching(size, "7.1");
      const line = screen.getByText("Live").parentElement;
      expect(line?.querySelector("[data-logo] img")).toHaveAttribute(
        "src",
        logoUrl(siteConfig.homeServerUrl, "wdtv", PASSCODE),
      );
    });

    it("passes full screen and picture in picture to the engine", async () => {
      await watching(size);
      await press("Full screen");
      await press("Picture in picture");
      expect(video.engine.toggleFullScreen).toHaveBeenCalledOnce();
      expect(video.engine.togglePictureInPicture).toHaveBeenCalledOnce();
    });

    it("tells the controls what the browser does with the picture", async () => {
      await watching(size);
      expect(button("Picture in picture")).toHaveAttribute(
        "aria-pressed",
        "false",
      );

      video.presents({ pictureInPicture: true });
      expect(button("Picture in picture")).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      video.presents({
        pictureInPicture: false,
        fullScreen: true,
        canPictureInPicture: false,
      });
      expect(button("Exit full screen")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Picture in picture" }),
      ).toBeNull();

      video.presents({ fullScreen: false, canFullScreen: false });
      expect(screen.queryByRole("button", { name: /full screen/i })).toBeNull();
    });
  });

  describe("changing channel", () => {
    const ways = {
      favorites: fromTab("Favorites"),
      "all channels": fromTab("All channels"),
      "the guide": guidePick,
    };

    it.each(Object.entries(ways))(
      "from %s shows the tuning screen, then the handoff",
      async (_from, pick) => {
        browserMemory().remember({ favorites: ["9.1"] });
        const animations = stubAnimate();
        try {
          await watching(size, "7.1");
          animations.played.length = 0;
          await pick("9.1");

          expect(tuningLine()).toHaveTextContent(
            "Tuning WCGO, Trivia Night Live",
          );
          expect(server.asked[0]?.request).toEqual({
            channel: "9.1",
            sessionId,
          });
          // Whatever it was chosen from is put away.
          expect(screen.queryByRole("dialog")).toBeNull();
          expect(video.engine.stop).toHaveBeenCalled();

          await server.answers();
          expect(loaded().at(-1)).toBe(streamOf("9.1"));
          await video.plays();
          const [settling, fading] = animations.played;
          expect(settling?.keyframes).toBe(HANDOFF.picture.keyframes);
          expect(settling?.element).toContainElement(
            screen.getByTestId("picture"),
          );
          expect(fading?.keyframes).toBe(HANDOFF.text.keyframes);
          act(() => fading?.finish());
          expect(tuningLine()).toBeNull();
          expect(title()).toHaveTextContent("Trivia Night Live");
          expect(browserMemory().remembered().lastChannel).toBe("9.1");
        } finally {
          animations.restore();
        }
      },
    );

    it("keeps a favorite starred in the browser", async () => {
      await watching(size, "7.1");
      if (way === "sideways") await press("Channels");
      fireEvent.click(screen.getByRole("tab", { name: "All channels" }));
      await press("Favorite 9.1");

      expect(browserMemory().remembered().favorites).toEqual(["9.1"]);
      expect(button("Favorite 9.1")).toHaveAttribute("aria-pressed", "true");
    });
  });

  describe("the captions and audio sheet", () => {
    it("lists the stream's tracks and passes the choice to the engine", async () => {
      withTracks();
      await watching(size, "7.1");

      await press("Captions");
      const sheet = within(dialog("Captions and audio"));
      fireEvent.click(sheet.getByRole("button", { name: "CC1" }));
      expect(video.engine.setCaptionTrack).toHaveBeenCalledWith("cc1");
      fireEvent.click(sheet.getByRole("button", { name: "Spanish" }));
      expect(video.engine.setAudioTrack).toHaveBeenCalledWith("1");

      fireEvent.click(sheet.getByRole("button", { name: "Done" }));
      await settle();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("the full page states", () => {
    it("shows the private screen when the passcode is refused", async () => {
      server.down = { kind: "private" };
      await open(size);
      expect(
        screen.getByRole("heading", { name: "Sorry, Discord TV is private." }),
      ).toBeVisible();
    });

    it("shows the offline screen when the home server cannot be reached", async () => {
      server.down = { kind: "offline" };
      await open(size);
      expect(
        screen.getByRole("heading", { name: "The TV is off right now" }),
      ).toBeVisible();

      server.down = null;
      await press("Check now");
      expect(server.tuning()).toBe("5.1");
    });
  });

  describe("a channel that cannot be tuned", () => {
    /** On 7.1 with friends about, and asking for 9.1. */
    async function asks() {
      await watching(size, "7.1");
      server.pushes({ viewers });
      await guidePick("9.1");
    }

    it("shows channel unavailable when every tuner is busy, and joins from it", async () => {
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
      // What was on comes back under the prompt.
      expect(loaded().at(-1)).toBe(streamOf("7.1"));

      fireEvent.click(prompt.getByRole("button", { name: row("5.1") }));
      await settle();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(server.tuning()).toBe("5.1");
    });

    it.each(["no_signal", "tune_failed"] as const)(
      "shows its state for %s",
      async (error) => {
        await asks();
        await server.refuses({ error });

        const prompt = within(unavailable("9.1"));
        expect(prompt.queryByText(/You can join/)).toBeNull();
        await press("Stay on 7.1");
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(title()).toHaveTextContent("Friday Night Football");
      },
    );

    it("offers the channels or another try when nothing is on to stay on", async () => {
      await open(size);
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
  });

  describe("Still watching?", () => {
    const asking = () =>
      screen.queryByRole("dialog", { name: "Still watching?" });

    it("appears after 2 hours, and carries on with Keep watching", async () => {
      await watching(size, "7.1");
      await pass(IDLE_MS);
      expect(asking()).toBeVisible();

      await press("Keep watching");
      expect(asking()).toBeNull();
      expect(server.client.heartbeat).toHaveBeenLastCalledWith(
        { sessionId, interacted: true },
        expect.anything(),
      );
    });

    it("leaves the channel with Stop, and offers the channels", async () => {
      await watching(size, "7.1");
      await pass(IDLE_MS);
      await press("Stop");

      expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
      expect(title()).toBeNull();
      await press(row("9.1"));
      expect(server.asked[0]?.request).toEqual({ channel: "9.1" });
    });

    it("leaves the channel when nobody answers in 60 seconds", async () => {
      await watching(size, "7.1");
      await pass(IDLE_MS + GRACE_MS);
      expect(asking()).toBeNull();
      expect(title()).toBeNull();
      expect(server.client.leave).toHaveBeenCalledWith({ sessionId });
    });
  });
});

describe("turning the phone", () => {
  it("keeps the same picture playing, upright to sideways and back", async () => {
    await watching(UPRIGHT, "7.1");
    const picture = screen.getByTestId("picture");
    video.engine.stop.mockClear();

    hold(SIDEWAYS);
    expect(layout()).toBe("phoneLandscape");
    hold(UPRIGHT);
    expect(layout()).toBe("phonePortrait");

    // The same element, so the video was never taken out of the page.
    expect(screen.getByTestId("picture")).toBe(picture);
    expect(createVideoEngine).toHaveBeenCalledOnce();
    expect(video.engine.load).toHaveBeenCalledOnce();
    expect(video.engine.stop).not.toHaveBeenCalled();
    expect(server.client.watch).toHaveBeenCalledOnce();
    expect(title()).toHaveTextContent("Friday Night Football");
  });

  it("keeps a channel that is being tuned on its way", async () => {
    await open(UPRIGHT);
    hold(SIDEWAYS);
    expect(tuningLine()).toHaveTextContent("Tuning WKLB");
    expect(server.asked).toHaveLength(1);

    await server.answers();
    await video.plays();
    expect(title()).toHaveTextContent("City Desk Tonight");
  });

  it("keeps the sound as it was", async () => {
    await watching(UPRIGHT);
    await press("Tap to unmute");
    hold(SIDEWAYS);
    expect(button("Mute")).toBeVisible();
    expect(video.engine.setMuted).toHaveBeenCalledOnce();
  });

  it("keeps the guide and the sheet of tracks open", async () => {
    withTracks();
    await watching(UPRIGHT, "7.1");
    await press("Guide");
    hold(SIDEWAYS);
    expect(dialog("Guide")).toBeVisible();
    hold(UPRIGHT);
    expect(dialog("Guide")).toBeVisible();

    await press("Close guide");
    await press("Captions");
    fireEvent.click(screen.getByRole("button", { name: "CC1" }));
    hold(SIDEWAYS);
    expect(dialog("Captions and audio")).toBeVisible();
    hold(UPRIGHT);
    expect(dialog("Captions and audio")).toBeVisible();
    expect(video.engine.setCaptionTrack).toHaveBeenCalledOnce();
  });

  it("puts the drawer away as the phone turns upright, where the channels are on the page", async () => {
    await watching(SIDEWAYS, "7.1");
    await press("Channels");
    expect(dialog("Channels")).toBeVisible();

    hold(UPRIGHT);
    await settle();
    hold(SIDEWAYS);
    expect(screen.queryByRole("dialog", { name: "Channels" })).toBeNull();
    expect(title()).toHaveTextContent("Friday Night Football");
  });

  it("keeps the channels offered when nothing is on", async () => {
    await watching(SIDEWAYS, "7.1");
    await pass(IDLE_MS + GRACE_MS);
    expect(dialog("Channels")).toBeVisible();

    hold(UPRIGHT);
    await settle();
    hold(SIDEWAYS);
    expect(dialog("Channels")).toBeVisible();
  });
});

describe("the volume keys", () => {
  /** Opens the shortcut sheet, as `?` does, and gives the keys it lists. */
  const shortcutKeys = async () => {
    const { actions } = vi.mocked(useShortcuts).mock.lastCall?.[0] ?? {};
    act(() => actions?.open("shortcuts"));
    await settle();
    const sheet = dialog("Keyboard shortcuts");
    return within(sheet)
      .getAllByRole("term")
      .map((keys) => keys.textContent);
  };

  it("keeps Up and Down, and lists them, where the page can set the volume", async () => {
    await watching(SIDEWAYS, "7.1");
    expect(vi.mocked(useShortcuts).mock.lastCall?.[1]).toEqual({
      canSetVolume: true,
    });
    expect(await shortcutKeys()).toContain("Up / Down");
  });

  it("leaves Up and Down off, and out of the list, where the browser keeps the volume to itself", async () => {
    // As Safari on an iPhone answers: every video is volume-locked.
    vi.spyOn(HTMLVideoElement.prototype, "matches").mockImplementation(
      (selector) => selector === ":volume-locked",
    );
    await watching(SIDEWAYS, "7.1");
    expect(vi.mocked(useShortcuts).mock.lastCall?.[1]).toEqual({
      canSetVolume: false,
    });
    const keys = await shortcutKeys();
    expect(keys).not.toContain("Up / Down");
    // The rest of the list is still there.
    expect(keys.length).toBeGreaterThan(1);
  });
});
