import {
  scenes,
  type GrantedScene,
  type Scene,
} from "@discord-tv/shared/fixtures";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelDrawerProps } from "../channels/ChannelDrawer";
import type { GuideSheetProps } from "../guide/GuideSheet";
import type { CaptionsAudioProps } from "../menus/CaptionsAudio";
import type { WatchingProps } from "../menus/Watching";
import type { PhoneScreenProps } from "../phone/PhoneScreen";
import type { ChannelUnavailableProps } from "../prompts/ChannelUnavailable";
import type { NumberEntryProps } from "../prompts/NumberEntry";
import type { ShortcutsProps } from "../prompts/Shortcuts";
import type { StillWatchingProps } from "../prompts/StillWatching";
import type { HandoffProps } from "../states/Handoff";
import type { NoSignalProps } from "../states/NoSignal";
import type { OfflineProps } from "../states/Offline";
import type { TuneFailedProps } from "../states/TuneFailed";
import type { TuningProps } from "../states/Tuning";
import { CaptionBox } from "../video/Picture";
import type { PlayerChromeProps, PlayerShadesProps } from "./PlayerChrome";
import {
  PlayerScreen,
  mustAnswer,
  type Layout,
  type PlayerActions,
  type PlayerScreenProps,
} from "./PlayerScreen";

/** What PlayerScreen gave each screen component the last time it drew. */
interface Given {
  PlayerChrome: PlayerChromeProps;
  PlayerShades: PlayerShadesProps;
  ChannelDrawer: ChannelDrawerProps;
  GuideSheet: GuideSheetProps;
  CaptionsAudio: CaptionsAudioProps;
  Watching: WatchingProps;
  PhoneScreen: PhoneScreenProps;
  StillWatching: StillWatchingProps;
  ChannelUnavailable: ChannelUnavailableProps;
  Shortcuts: ShortcutsProps;
  NumberEntry: NumberEntryProps;
  Private: object;
  Offline: OfflineProps;
  Tuning: TuningProps;
  Handoff: HandoffProps;
  NoSignal: NoSignalProps;
  TuneFailed: TuneFailedProps;
}

// Each screen component is replaced by one that only notes its props, so
// these tests hold whatever tickets 19 to 26 put in those files. The two
// that are handed the picture pass it on.
const { given, noting } = vi.hoisted(() => {
  const given: Partial<Given> = {};
  const noting = <Name extends keyof Given>(name: Name) => ({
    [name]: (
      props: Given[Name] & { children?: ReactNode; picture?: ReactNode },
    ) => {
      given[name] = props;
      return props.children ?? props.picture ?? null;
    },
  });
  return { given, noting };
});

vi.mock("./PlayerChrome", () => ({
  ...noting("PlayerChrome"),
  ...noting("PlayerShades"),
}));
vi.mock("../channels/ChannelDrawer", () => noting("ChannelDrawer"));
vi.mock("../guide/GuideSheet", () => noting("GuideSheet"));
vi.mock("../menus/CaptionsAudio", () => noting("CaptionsAudio"));
vi.mock("../menus/Watching", () => noting("Watching"));
vi.mock("../phone/PhoneScreen", () => noting("PhoneScreen"));
vi.mock("../prompts/StillWatching", () => noting("StillWatching"));
vi.mock("../prompts/ChannelUnavailable", () => noting("ChannelUnavailable"));
vi.mock("../prompts/Shortcuts", () => noting("Shortcuts"));
vi.mock("../prompts/NumberEntry", () => noting("NumberEntry"));
vi.mock("../states/Private", () => noting("Private"));
vi.mock("../states/Offline", () => noting("Offline"));
vi.mock("../states/Tuning", () => noting("Tuning"));
vi.mock("../states/Handoff", () => noting("Handoff"));
vi.mock("../states/NoSignal", () => noting("NoSignal"));
vi.mock("../states/TuneFailed", () => noting("TuneFailed"));

const actions = {} as PlayerActions;

const page = (
  scene: Scene,
  layout: Layout = "desktop",
  more: Partial<PlayerScreenProps> = {},
) => (
  <PlayerScreen
    layout={layout}
    touch={layout !== "desktop"}
    state={scene}
    actions={actions}
    video={<video data-testid="video" />}
    {...more}
  />
);

const draw = (scene: Scene, layout?: Layout) => render(page(scene, layout));

const drawn = () => Object.keys(given).sort();

beforeEach(() => {
  for (const name of drawn()) delete given[name as keyof Given];
});

describe("without a way in", () => {
  it("draws the private screen and nothing else", () => {
    draw(scenes.private);
    expect(drawn()).toEqual(["Private"]);
    expect(screen.queryByTestId("video")).not.toBeInTheDocument();
  });

  it("draws the offline screen with who to reach and when it last tried", () => {
    draw(scenes.offline);
    expect(drawn()).toEqual(["Offline"]);
    expect(given.Offline).toEqual({
      contactName: "Isaac",
      lastCheckedAt: scenes.offline.lastCheckedAt,
      actions,
    });
  });
});

describe("the desktop layout", () => {
  it("draws every part but the phone's", () => {
    draw(scenes.playing);
    expect(drawn()).toEqual(
      [
        "PlayerChrome",
        "PlayerShades",
        "ChannelDrawer",
        "GuideSheet",
        "CaptionsAudio",
        "Watching",
        "StillWatching",
        "ChannelUnavailable",
        "Shortcuts",
        "NumberEntry",
        "Tuning",
        "Handoff",
        "NoSignal",
        "TuneFailed",
      ].sort(),
    );
  });

  it("gives the chrome the channel on screen and the total watching", () => {
    draw(scenes.playing);
    expect(given.PlayerChrome).toMatchObject({
      channel: { number: "7.1", name: "WDTV" },
      now: scenes.playing.now,
      watching: 5,
      muted: false,
      volume: 0.7,
      touch: false,
      controls: "shown",
      open: null,
      actions,
    });
  });

  it("tells the chrome what the browser does with the picture", () => {
    const presentation = {
      fullScreen: true,
      pictureInPicture: false,
      canFullScreen: true,
      canPictureInPicture: false,
    };
    render(
      <PlayerScreen
        layout="desktop"
        touch={false}
        state={scenes.playing}
        actions={actions}
        video={null}
        presentation={presentation}
      />,
    );
    expect(given.PlayerChrome?.presentation).toBe(presentation);
  });

  it("leaves the chrome to draw the artboards' controls when nobody says", () => {
    draw(scenes.playing);
    expect(given.PlayerChrome?.presentation).toBeUndefined();
  });

  it("starts muted and hides the chrome as the state says", () => {
    draw(scenes.muted);
    expect(given.PlayerChrome?.muted).toBe(true);
    draw(scenes.idleCaptions);
    expect(given.PlayerChrome?.controls).toBe("hidden");
  });

  // The chrome stays usable above the drawer and the guide, and its shades
  // must not dim their rows. Parts written side by side are drawn in the
  // order they are written, each over the ones before it.
  it("draws the shades, then the drawer and the guide, then the chrome", () => {
    draw(scenes.drawerAll);
    const layers = [
      "PlayerShades",
      "ChannelDrawer",
      "GuideSheet",
      "PlayerChrome",
    ];
    expect(Object.keys(given).filter((part) => layers.includes(part))).toEqual(
      layers,
    );
  });

  it.each(["idleCaptions", "guideToday"] as const)(
    "gives the shades what the chrome shows by (%s)",
    (scene) => {
      draw(scenes[scene]);
      const { channel, controls, open } = given.PlayerChrome ?? {};
      expect(given.PlayerShades).toEqual({ channel, controls, open });
    },
  );

  it("keeps everything closed until the viewer opens it", () => {
    draw(scenes.playing);
    expect(given.ChannelDrawer?.open).toBe(false);
    expect(given.GuideSheet?.guide).toBeNull();
    expect(given.CaptionsAudio?.open).toBe(false);
    expect(given.Watching?.open).toBe(false);
    expect(given.Shortcuts?.open).toBe(false);
    expect(given.StillWatching?.asking).toBeNull();
    expect(given.ChannelUnavailable?.failure).toBeNull();
    expect(given.NumberEntry?.digits).toBeNull();
    expect(given.Tuning?.tuning).toBeNull();
    expect(given.NoSignal?.channel).toBeNull();
    expect(given.TuneFailed?.channel).toBeNull();
  });

  it("opens the drawer on the tab the state names", () => {
    draw(scenes.drawerFavorites);
    expect(given.ChannelDrawer).toMatchObject({
      open: true,
      tab: "favorites",
      current: "7.1",
      favorites: ["5.1", "7.1", "11.1"],
      viewers: scenes.drawerFavorites.viewers,
      availability: { anyChannel: true },
      actions,
    });
    expect(given.ChannelDrawer?.channels).toBe(scenes.drawerFavorites.channels);
    expect(given.PlayerChrome?.open).toBe("drawer");
  });

  it("opens the guide on the day the state names", () => {
    draw(scenes.guideTomorrow);
    expect(given.GuideSheet).toMatchObject({
      guide: { day: 1 },
      current: "7.1",
      now: scenes.guideTomorrow.now,
      actions,
    });
    expect(given.GuideSheet?.guide).toBe(scenes.guideTomorrow.open);
    expect(given.PlayerChrome?.open).toBe("guide");
  });

  it("opens the captions and audio menu with what the picture carries", () => {
    draw(scenes.captionsAudio);
    expect(given.CaptionsAudio).toEqual({
      open: true,
      tracks: scenes.captionsAudio.picture?.tracks,
      captionTrack: "cc1",
      audioTrack: "audio-1",
      actions,
    });
  });

  it("opens the who is watching menu", () => {
    draw(scenes.watching);
    expect(given.Watching).toMatchObject({
      open: true,
      viewers: { "5.1": 1, "7.1": 3, "11.1": 1 },
      current: "7.1",
      actions,
    });
  });

  it("opens the keyboard shortcuts", () => {
    draw(scenes.shortcuts);
    expect(given.Shortcuts).toEqual({ open: true, actions });
  });

  it("tells the keyboard shortcuts and the chrome the page cannot set the volume", () => {
    render(
      <PlayerScreen
        layout="desktop"
        touch={false}
        state={scenes.shortcuts}
        actions={actions}
        video={null}
        canSetVolume={false}
      />,
    );
    expect(given.Shortcuts?.canSetVolume).toBe(false);
    expect(given.PlayerChrome?.canSetVolume).toBe(false);
  });

  it("asks whether the viewer is still watching once the time has come", () => {
    draw(scenes.stillWatching);
    expect(given.StillWatching).toEqual({
      asking: scenes.stillWatching.stillWatching,
      now: scenes.stillWatching.now,
      actions,
    });
  });

  it("shows the channel being tuned, and tells the handoff", () => {
    draw(scenes.tuning);
    expect(given.Tuning?.tuning).toEqual({
      number: "9.1",
      name: "WCGO",
      title: "Trivia Night Live",
    });
    expect(given.Handoff).toMatchObject({ tuning: true, failed: false });

    draw(scenes.playing);
    expect(given.Handoff).toMatchObject({ tuning: false, failed: false });
  });

  it("tells the handoff when the wait ended without a picture", () => {
    draw(scenes.noSignal);
    expect(given.Handoff).toMatchObject({ tuning: false, failed: true });
  });

  it("does not tell the chrome of a menu that has no picture to list", () => {
    draw({
      ...scenes.firstVisit,
      tuning: null,
      open: { panel: "captions-audio" },
    });
    expect(given.CaptionsAudio).toBeUndefined();
    expect(given.PlayerChrome?.open).toBeNull();
  });

  it("offers the channels that are on when the one asked for cannot be had", () => {
    draw(scenes.channelUnavailable);
    expect(given.ChannelUnavailable).toMatchObject({
      failure: { channel: "9.1", joinable: ["5.1", "7.1", "11.1", "20.1"] },
      viewers: scenes.channelUnavailable.viewers,
      current: "7.1",
      actions,
    });
    expect(given.NoSignal?.channel).toBeNull();
    expect(given.TuneFailed?.channel).toBeNull();
  });
});

describe("the states the design does not draw", () => {
  it("no signal", () => {
    draw(scenes.noSignal);
    expect(given.NoSignal).toEqual({ channel: "9.1", stayOn: "7.1", actions });
    expect(given.TuneFailed?.channel).toBeNull();
    expect(given.ChannelUnavailable?.failure).toBeNull();
  });

  it("a failed tune", () => {
    draw(scenes.tuneFailed);
    expect(given.TuneFailed).toEqual({
      channel: "9.1",
      stayOn: "7.1",
      actions,
    });
    expect(given.NoSignal?.channel).toBeNull();
  });

  it("a failed tune with no channel to stay on", () => {
    draw(scenes.tuneFailedNothingToStayOn);
    expect(given.TuneFailed).toEqual({ channel: "5.1", stayOn: null, actions });
  });

  it("an unavailable drawer row", () => {
    draw(scenes.drawerUnavailable);
    expect(given.ChannelDrawer).toMatchObject({
      open: true,
      availability: {
        anyChannel: false,
        joinable: ["5.1", "7.1", "11.1", "20.1"],
      },
    });
  });

  it("empty favorites", () => {
    draw(scenes.drawerEmptyFavorites);
    expect(given.ChannelDrawer).toMatchObject({
      open: true,
      tab: "favorites",
      favorites: [],
    });
  });

  it("a channel with no captions", () => {
    draw(scenes.captionsAudioNoCaptions);
    expect(given.CaptionsAudio).toMatchObject({
      open: true,
      tracks: { captions: [] },
      captionTrack: null,
    });
  });

  it("a channel with one audio track", () => {
    draw(scenes.captionsAudioOneAudioTrack);
    expect(given.CaptionsAudio?.open).toBe(true);
    expect(given.CaptionsAudio?.tracks.audio).toHaveLength(1);
  });

  it("channel number entry", () => {
    draw(scenes.numberEntry);
    expect(given.NumberEntry).toEqual({ digits: "20" });
  });

  it("a first visit with no last channel", () => {
    draw(scenes.firstVisit);
    expect(given.Tuning?.tuning).toEqual({
      number: "5.1",
      name: "WKLB",
      title: "City Desk Tonight",
    });
    expect(given.PlayerChrome).toMatchObject({ channel: null, watching: 0 });
    expect(given.ChannelDrawer?.current).toBeNull();
    // Nothing is playing, so there are no tracks to list.
    expect(given.CaptionsAudio).toBeUndefined();
  });
});

describe.each(["phonePortrait", "phoneLandscape"] as const)(
  "the %s layout",
  (layout) => {
    it("hands the phone what the desktop parts are given", () => {
      draw(scenes.captionsAudio, layout);
      const phone = given.PhoneScreen;
      expect(phone?.layout).toBe(layout);
      expect(phone?.chrome).toMatchObject({
        channel: { number: "7.1" },
        watching: 5,
        touch: true,
        open: "captions-audio",
      });
      expect(phone?.drawer).toMatchObject({ open: false, current: "7.1" });
      expect(phone?.guide.guide).toBeNull();
      expect(phone?.captionsAudio).toMatchObject({
        open: true,
        captionTrack: "cc1",
      });
    });

    it("leaves the desktop parts out, and the who is watching menu (D15)", () => {
      draw(scenes.watching, layout);
      expect(given.PhoneScreen?.chrome.open).toBeNull();
      for (const part of [
        "PlayerChrome",
        "PlayerShades",
        "ChannelDrawer",
        "GuideSheet",
        "CaptionsAudio",
        "Watching",
      ]) {
        expect(drawn()).not.toContain(part);
      }
    });

    it("draws the full page states and the prompts over the phone", () => {
      draw(scenes.noSignal, layout);
      expect(given.NoSignal?.channel).toBe("9.1");
      draw(scenes.stillWatching, layout);
      expect(given.StillWatching?.asking).not.toBeNull();
      draw(scenes.tuning, layout);
      expect(given.Tuning?.tuning?.number).toBe("9.1");
    });
  },
);

describe("the picture", () => {
  it.each(["desktop", "phonePortrait", "phoneLandscape"] as const)(
    "is in the page once in the %s layout",
    (layout) => {
      draw(scenes.playing, layout);
      expect(screen.getAllByTestId("video")).toHaveLength(1);
    },
  );

  it("stays mounted when the phone is turned", () => {
    const { rerender } = draw(scenes.playing, "phonePortrait");
    const video = screen.getByTestId("video");
    rerender(page(scenes.playing, "phoneLandscape"));
    expect(screen.getByTestId("video")).toBe(video);
  });
});

describe("the captions", () => {
  // The picture draws its captions into the layer it is given, if any.
  const withCaption = (scene: Scene, layout: Layout = "desktop") =>
    render(page(scene, layout, { video: <Caption /> }));
  const caption = () => screen.getByText("AND HE TAKES IT").closest("p");

  it("are drawn over the desktop's shades, in a layer of their own", () => {
    const { container } = withCaption(scenes.playing);
    const layer = caption()?.parentElement;
    const picture = screen.getByTestId("picture");
    expect(picture).not.toContainElement(caption() ?? null);
    // The shades draw nothing here, so the picture is all that lies under it.
    expect(layer?.previousElementSibling).toContainElement(picture);
    expect(container.querySelector("main")).toContainElement(layer ?? null);
  });

  it("go with the picture while another channel is tuned", () => {
    withCaption(scenes.tuning);
    expect(caption()?.parentElement).not.toBeVisible();
  });

  it("wait while the picture is stopped, whose button would cover them", () => {
    render(
      page(scenes.playing, "desktop", { video: <Caption />, paused: true }),
    );
    expect(caption()?.parentElement).not.toBeVisible();
  });

  it("are told where the desktop's bottom block is", () => {
    draw(scenes.playing);
    expect(given.PlayerChrome?.placeBottom).toBeTypeOf("function");
  });

  it.each(["phonePortrait", "phoneLandscape"] as const)(
    "give the phone a layer to draw where it wants them (%s)",
    (layout) => {
      draw(scenes.playing, layout);
      expect(given.PhoneScreen?.captionLayer).toBeTruthy();
      expect(given.PhoneScreen?.chrome.placeBottom).toBeTypeOf("function");
    },
  );
});

/** A picture with a caption on it, as `Picture` draws one. */
function Caption() {
  return (
    <div data-testid="picture">
      <CaptionBox rows={["AND HE TAKES IT"]} />
    </div>
  );
}

describe("a stopped picture", () => {
  const drawStopped = (scene: Scene, layout?: Layout) => {
    const play = vi.fn();
    const drawn = render(
      page(scene, layout, { paused: true, actions: { ...actions, play } }),
    );
    return { ...drawn, play };
  };
  const playButton = () => screen.queryByRole("button", { name: "Play" });

  it("plays when nobody says otherwise", () => {
    draw(scenes.playing);
    expect(given.PlayerChrome?.paused).toBe(false);
    expect(playButton()).not.toBeInTheDocument();
  });

  it("shows the way to play over a desktop's picture, and tells the chrome", async () => {
    const { play } = drawStopped(scenes.playing);
    expect(given.PlayerChrome?.paused).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(play).toHaveBeenCalledOnce();
  });

  it.each(["phonePortrait", "phoneLandscape"] as const)(
    "leaves the button to the phone's own arrangement in the %s layout",
    (layout) => {
      drawStopped(scenes.playing, layout);
      expect(given.PhoneScreen?.chrome.paused).toBe(true);
      expect(playButton()).not.toBeInTheDocument();
    },
  );

  it.each(["drawerAll", "guideToday"] as const)(
    "keeps the button back while the panel of %s lies over the picture",
    (name) => {
      drawStopped(scenes[name]);
      expect(given.PlayerChrome?.paused).toBe(true);
      expect(playButton()).not.toBeInTheDocument();
    },
  );

  it("keeps the button under a menu, which covers a corner", () => {
    drawStopped(scenes.captionsAudio);
    expect(playButton()).toBeInTheDocument();
  });

  // What the viewer is shown then is the tuning screen or the prompt, and
  // on a first visit there is no picture to speak of.
  it.each([
    "tuning",
    "noSignal",
    "channelUnavailable",
    "stillWatching",
    "firstVisit",
    "numberEntry",
  ] as const)("is not said during %s", (name) => {
    drawStopped(scenes[name]);
    expect(given.PlayerChrome?.paused).toBe(false);
    expect(playButton()).not.toBeInTheDocument();
  });

  it("keeps the mouse pointer, whatever the controls do", () => {
    const { container } = drawStopped(scenes.idleCaptions);
    expect(container.firstElementChild).not.toHaveAttribute("data-pointer");
  });
});

describe("the mouse pointer", () => {
  const pointer = (scene: Scene, layout?: Layout) =>
    draw(scene, layout).container.firstElementChild?.getAttribute(
      "data-pointer",
    ) ?? null;
  const idle = scenes.idleCaptions;

  it("goes with the controls over the picture", () => {
    expect(pointer(idle)).toBe("hidden");
  });

  it("stays while the controls show", () => {
    expect(pointer(scenes.playing)).toBeNull();
  });

  it("comes back with the controls", () => {
    const { container, rerender } = draw(idle);
    expect(container.firstElementChild).toHaveAttribute(
      "data-pointer",
      "hidden",
    );
    rerender(page({ ...idle, controls: "shown" }));
    expect(container.firstElementChild).not.toHaveAttribute("data-pointer");
  });

  it.each(["phonePortrait", "phoneLandscape"] as const)(
    "is left alone in the %s layout",
    (layout) => {
      expect(pointer(idle, layout)).toBeNull();
    },
  );

  const covered: [string, Partial<GrantedScene>][] = [
    ["a panel", { open: { panel: "drawer" } }],
    ["the shortcuts", { open: { panel: "shortcuts" } }],
    ["a channel being tuned", { tuning: "9.1" }],
    ["no signal", { failure: scenes.noSignal.failure }],
    ["a failed tune", { failure: scenes.tuneFailed.failure }],
    [
      "a channel that cannot be had",
      { failure: scenes.channelUnavailable.failure },
    ],
    [
      "still watching",
      {
        now: scenes.stillWatching.now,
        stillWatching: scenes.stillWatching.stillWatching,
      },
    ],
    ["a channel number being typed", { numberEntry: "20" }],
  ];

  it.each(covered)("stays while %s shows", (_, change) => {
    expect(pointer({ ...idle, ...change })).toBeNull();
  });

  it("is left alone without a way in", () => {
    expect(pointer(scenes.private)).toBeNull();
    expect(pointer(scenes.offline)).toBeNull();
  });
});

it("says which layout it is drawing", () => {
  const { container } = draw(scenes.playing, "phoneLandscape");
  expect(container.firstElementChild).toHaveAttribute(
    "data-layout",
    "phoneLandscape",
  );
});

describe("mustAnswer", () => {
  const { stillWatching, now } = scenes.stillWatching;

  it.each([
    ["no signal", scenes.noSignal],
    ["a failed tune", scenes.tuneFailed],
    ["a channel that cannot be had", scenes.channelUnavailable],
    ["Still watching? once it is time", scenes.stillWatching],
  ])("is true while %s shows", (_, scene) => {
    expect(mustAnswer(scene)).toBe(true);
  });

  it.each([
    ["nothing is asked", scenes.playing],
    ["a panel is open", scenes.shortcuts],
    ["a channel is being tuned", scenes.tuning],
    [
      "Still watching? is not yet time",
      { ...scenes.stillWatching, now: (stillWatching?.asksAt ?? now) - 1 },
    ],
  ])("is false while %s", (_, scene) => {
    expect(mustAnswer(scene)).toBe(false);
  });
});
