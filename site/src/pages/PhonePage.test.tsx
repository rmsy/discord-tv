import type {
  Availability,
  ChannelNumber,
  ViewerCounts,
  WatchRequest,
  WatchResponse,
} from "@discord-tv/shared";
import {
  designChannels,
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
  type EventStreamHandlers,
  type Failure,
  type HomeServerClient,
  type Outcome,
  type Refusal,
} from "../api";
import { App } from "../App";
import { HANDOFF } from "../states/motion";
import { stubAnimate } from "../states/testing";
import {
  createVideoEngine,
  type VideoEngine,
  type VideoErrorKind,
  type VideoState,
} from "../video";
import type { Player } from "./usePlayer";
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
  useShortcuts: (player: Player) => player,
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

// The home server and the video engine, as PlayerPage.test.tsx stands them in.

const PASSCODE = "let me in";
/** T6, as the fake home server keeps it. */
const IDLE_MS = 2 * HOUR;
const GRACE_MS = MINUTE;

/** Lets every answer that is ready reach the page. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const ok = <T,>(value: T): Outcome<T> => ({ ok: true, value });
const failed = (failure: Failure): Outcome<never> => ({ ok: false, failure });
const refused = (error: Refusal) => failed({ kind: "refused", error });

/** The home server, as far as the page can tell. A test drives it by hand. */
function fakeServer() {
  /** Watch requests the server has not answered yet, oldest first. */
  const asked: {
    request: WatchRequest;
    signal: AbortSignal | undefined;
    settle: (outcome: Outcome<WatchResponse>) => void;
  }[] = [];
  let pushed: EventStreamHandlers | null = null;
  /** When the viewer last did something, as the server heard it. */
  let idleSince = Date.now();
  const server = {
    /** What every request but a watch fails with. Null while the server is up. */
    down: null as Failure | null,
    channels: designChannels.channels,
    /** False once the server has dropped the page's session. */
    session: true,
  };

  const client = {
    channels: vi.fn<HomeServerClient["channels"]>(() =>
      Promise.resolve(
        server.down ? failed(server.down) : ok({ channels: server.channels }),
      ),
    ),
    // One programme a channel, all day long, that only the guide knows of.
    guide: vi.fn<HomeServerClient["guide"]>(({ from, to }) =>
      Promise.resolve(
        ok({
          from,
          to,
          guideEndsAt: to,
          channels: server.channels.map(({ number }) => ({
            number,
            programmes: [
              {
                title: `Listed on ${number}`,
                subtitle: null,
                startsAt: from,
                endsAt: to,
              },
            ],
          })),
        }),
      ),
    ),
    watch: vi.fn<HomeServerClient["watch"]>(
      (request, { signal } = {}) =>
        new Promise((settle) => {
          asked.push({ request, signal, settle });
          signal?.addEventListener("abort", () =>
            settle(failed({ kind: "aborted" })),
          );
        }),
    ),
    // The idle rule as the home server keeps it (T6).
    heartbeat: vi.fn<HomeServerClient["heartbeat"]>(({ interacted }) => {
      if (server.down) return Promise.resolve(failed(server.down));
      const now = Date.now();
      if (!server.session || now >= idleSince + IDLE_MS + GRACE_MS) {
        server.session = false;
        return Promise.resolve(refused({ error: "unknown_session" }));
      }
      if (interacted) idleSince = now;
      return Promise.resolve(
        ok({
          serverTime: now,
          targetDelayMs: 8000,
          stillWatching: {
            asksAt: idleSince + IDLE_MS,
            stopsAt: idleSince + IDLE_MS + GRACE_MS,
          },
        }),
      );
    }),
    leave: vi.fn<HomeServerClient["leave"]>(() =>
      Promise.resolve(ok<void>(undefined)),
    ),
    leaveOnClose: vi.fn<HomeServerClient["leaveOnClose"]>(),
    events: vi.fn<HomeServerClient["events"]>((handlers) => {
      pushed = handlers;
      return { close: () => void (pushed = null) };
    }),
  } satisfies HomeServerClient;

  async function fails(failure: Failure) {
    asked.shift()?.settle(failed(failure));
    await settle();
  }

  return Object.assign(server, {
    asked,
    client,
    /** The channel of the watch request waiting for an answer. */
    tuning: () => asked[0]?.request.channel ?? null,
    /** The picture is ready: answers the oldest watch request. */
    async answers() {
      const watch = asked.shift();
      if (!watch) throw new Error("No watch request is waiting");
      const { channel } = watch.request;
      idleSince = Date.now();
      server.session = true;
      watch.settle(
        ok({
          sessionId,
          channel,
          joined: false,
          playlistPath: `/hls/${channel}/index.m3u8`,
          heartbeatIntervalMs: 10_000,
          serverTime: Date.now(),
          targetDelayMs: 8000,
        }),
      );
      await settle();
    },
    /** Answers the oldest watch request with one of the contract's errors. */
    refuses: (error: Refusal) => fails({ kind: "refused", error }),
    /** Answers the oldest watch request as a server that has gone would. */
    fails,
    pushes(event: { viewers?: ViewerCounts; availability?: Availability }) {
      act(() => {
        if (event.viewers) pushed?.onViewers(event.viewers);
        if (event.availability) pushed?.onAvailability(event.availability);
      });
    },
    dropsEvents() {
      act(() => pushed?.onConnection?.(false));
    },
  });
}

/** The video engine, with the picture started and stopped by hand. */
function fakeEngine() {
  const listeners = new Set<() => void>();
  const errorListeners = new Set<(error: { kind: VideoErrorKind }) => void>();
  let state: VideoState = {
    playback: "idle",
    muted: true,
    volume: 1,
    stream: null,
    captionTrack: null,
    fullScreen: false,
    pictureInPicture: false,
    canFullScreen: true,
    canPictureInPicture: true,
  };
  const set = (change: Partial<VideoState>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  const engine = {
    video: document.createElement("video"),
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    captions: { get: () => ({ rows: [] }), subscribe: () => () => {} },
    load: vi.fn<VideoEngine["load"]>(() => set({ playback: "loading" })),
    stop: vi.fn(() => set({ playback: "idle", stream: null })),
    setClock: vi.fn(),
    delayMs: () => null,
    resume: vi.fn(),
    setMuted: vi.fn((muted: boolean) => set({ muted })),
    setVolume: vi.fn((volume: number) => set({ volume })),
    setCaptionTrack: vi.fn(),
    setAudioTrack: vi.fn(),
    togglePictureInPicture: vi.fn(),
    toggleFullScreen: vi.fn(),
    onError: (listener: (error: { kind: VideoErrorKind }) => void) => {
      errorListeners.add(listener);
      return () => void errorListeners.delete(listener);
    },
    destroy: vi.fn(),
  } satisfies VideoEngine;
  return {
    engine,
    /** The picture is moving. */
    async plays() {
      act(() => set({ playback: "playing" }));
      await settle();
    },
    /** The browser will not start the picture by itself. */
    holds() {
      act(() => set({ playback: "paused" }));
    },
    /** The picture stopped, as the engine reports it. */
    async stops(kind: VideoErrorKind) {
      act(() => {
        set({ playback: "idle", stream: null });
        for (const listener of [...errorListeners]) listener({ kind });
      });
      await settle();
    },
  };
}

type Size = readonly [width: number, height: number];
/** An iPhone 14, held upright and turned sideways. */
const UPRIGHT: Size = [390, 844];
const SIDEWAYS: Size = [844, 390];

let server: ReturnType<typeof fakeServer>;
let video: ReturnType<typeof fakeEngine>;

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

    it("passes full screen and picture in picture to the engine", async () => {
      await watching(size);
      await press("Full screen");
      await press("Picture in picture");
      expect(video.engine.toggleFullScreen).toHaveBeenCalledOnce();
      expect(video.engine.togglePictureInPicture).toHaveBeenCalledOnce();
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
