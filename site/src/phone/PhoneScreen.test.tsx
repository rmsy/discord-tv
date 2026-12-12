import {
  designGuide,
  fullGuide,
  MINUTE,
  NOW,
  scenes,
  type GrantedScene,
} from "@discord-tv/shared/fixtures";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { chooseLayout } from "../App";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";
import { GUIDE_SHEET_ID } from "../guide/GuideSheet";
import { captionsAudioId } from "../menus/CaptionsAudio";
import chrome from "../player/PlayerChrome.module.css";
import { PlayerScreen, type PlayerActions } from "../player/PlayerScreen";
import screenStyles from "../player/PlayerScreen.module.css";
import { IDLE_MS } from "../player/useIdle";
import { findLogos, Logos } from "../ui";
import { CaptionBox } from "../video/Picture";
import landscape from "./LandscapeChrome.module.css";
import landscapeCss from "./LandscapeChrome.module.css?raw";
import phone from "./PhoneScreen.module.css";
import { LandscapeChrome } from "./LandscapeChrome";
import { PortraitPlayer } from "./PortraitPlayer";

// These draw the phone layouts the way the page does: through PlayerScreen,
// from a fixture scene, at the size of an iPhone 14 held each way.

afterEach(() => {
  vi.useRealTimers();
});

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

type Size = readonly [width: number, height: number];
const UPRIGHT: Size = [390, 844];
const SIDEWAYS: Size = [844, 390];

function spies(): PlayerActions {
  return {
    tune: vi.fn(),
    stay: vi.fn(),
    play: vi.fn(),
    setMuted: vi.fn(),
    setVolume: vi.fn(),
    togglePictureInPicture: vi.fn(),
    toggleFullScreen: vi.fn(),
    setControls: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    setDrawerTab: vi.fn(),
    toggleFavorite: vi.fn(),
    setGuideDay: vi.fn(),
    setCaptionTrack: vi.fn(),
    setAudioTrack: vi.fn(),
    keepWatching: vi.fn(),
    stop: vi.fn(),
    checkNow: vi.fn(),
  };
}

/**
 * Draws a scene on a phone of `size`, with the logos its channels have.
 * `change` draws it again, changed or turned.
 */
function draw(
  scene: GrantedScene,
  size: Size,
  paused = false,
  video: ReactNode = <div data-testid="picture" />,
) {
  const actions = spies();
  const view = (state: GrantedScene, [width, height]: Size) => (
    <Logos value={findLogos(state.channels, ({ id }) => `/logos/${id}.png`)}>
      <PlayerScreen
        layout={chooseLayout(width, height, true)}
        touch
        state={state}
        actions={actions}
        video={video}
        paused={paused}
      />
    </Logos>
  );
  const { rerender, unmount } = render(view(scene, size));
  return {
    actions,
    unmount,
    change: (changes: Partial<GrantedScene>, to: Size = size) =>
      rerender(view({ ...scene, ...changes }, to)),
  };
}

/**
 * What an element says to a screen reader, with the lone spaces between its
 * parts closed up: an image by its text alternative, and nothing hidden.
 */
function said(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll("[aria-hidden]")) hidden.remove();
  for (const image of copy.querySelectorAll("img")) {
    image.replaceWith(` ${image.alt} `);
  }
  return copy.textContent.replace(/\s+/g, " ").trim();
}
const names = (elements: Element[]) =>
  elements.map(
    (element) => element.getAttribute("aria-label") ?? said(element),
  );

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const controlGroup = () => screen.queryByRole("group", { name: "Controls" });
/** What is playing over the picture sideways, with its controls. */
const playingBlock = () =>
  controlGroup()?.closest(`.${landscape.bottom ?? "missing"}`) ?? null;
const controls = () => within(controlGroup()!);
const picture = () => screen.getByTestId("picture");
const dialog = (name: string) => screen.getByRole("dialog", { name });
const tab = (name: string) => screen.getByRole("tab", { name });

/** The rows of the channel list on the page of a phone held upright. */
const channelRows = () =>
  within(screen.getByRole("tabpanel")).queryAllByRole("listitem");
/** A row's two controls: the row itself, then its star. */
const rowOf = (number: string) => {
  const row = channelRows().find((item) => said(item).startsWith(`${number} `));
  if (!row) throw new Error(`${number} is not listed`);
  const [main, star] = within(row).getAllByRole("button");
  if (!main || !star) throw new Error(`${number} has no star`);
  return { main, star };
};

/** The rows of the guide's list of what is on now. */
const guideRows = () => within(dialog("Guide")).queryAllByRole("listitem");

describe("upright: the player", () => {
  it("has the picture at the top, with the invitation to unmute over it", () => {
    const { actions } = draw(scenes.muted, UPRIGHT);
    // The picture's own box holds it, so it lies over the picture. The
    // picture is wrapped by the handoff, so the box is further up.
    const box = picture().closest(`.${phone.picture}`);
    const invitation = within(box as HTMLElement).getByRole("button", {
      name: "Tap to unmute",
    });
    fireEvent.click(invitation);
    expect(actions.setMuted).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("says what is playing, how many are watching and how far through it is", () => {
    draw(scenes.muted, UPRIGHT);
    expect(screen.getByText("Live")).toBeVisible();
    expect(screen.getByText("7.1 WDTV")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 1, name: "Friday Night Football" }),
    ).toBeVisible();
    expect(
      screen.getByText("Harbor City at Lakeview, until 10:00 PM"),
    ).toBeVisible();

    const progress = screen.getByRole("progressbar", {
      name: "Programme progress",
    }).parentElement!;
    expect(within(progress).getByText("7:00")).toBeVisible();
    expect(within(progress).getByText("10:00")).toBeVisible();
  });

  it("writes how many are watching as plain text, with no menu (D15)", () => {
    draw(scenes.muted, UPRIGHT);
    expect(screen.getByText("5 watching")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^5 watching/ })).toBeNull();
  });

  it("writes the title at the phone's size", () => {
    draw(scenes.muted, UPRIGHT);
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      chrome.titleMd!,
    );
  });

  it("cuts a long channel line short before how many are watching", () => {
    const long =
      "WDTV Harbor City Community Television, the Lake Country's Own";
    draw(
      {
        ...scenes.muted,
        channels: scenes.muted.channels.map((channel) =>
          channel.number === "7.1" ? { ...channel, name: long } : channel,
        ),
      },
      UPRIGHT,
    );
    // The count sits at the end of the first line, beside the channel's
    // line. The name takes only the room the count leaves, and is cut with
    // an ellipsis.
    const name = screen.getByText(`7.1 ${long}`);
    const count = screen.getByText("5 watching").parentElement!;
    const line = name.closest("p")!;
    expect(line.nextElementSibling).toBe(count);
    expect(line.parentElement).toHaveClass(chrome.firstLine!);
    expect(name).toHaveClass(chrome.name!);
  });

  it("has five controls and no volume slider, muted or not", () => {
    const { change } = draw(scenes.muted, UPRIGHT);
    const five = () => names(controls().getAllByRole("button"));
    expect(five()).toEqual([
      "Unmute",
      "Captions",
      "Audio track",
      "Picture in picture",
      "Full screen",
    ]);
    expect(screen.queryByRole("slider")).toBeNull();

    change({ muted: false });
    expect(five()[0]).toBe("Mute");
    expect(five()).toHaveLength(5);
    expect(screen.queryByRole("slider")).toBeNull();
    // The invitation goes once the sound is on.
    expect(screen.queryByRole("button", { name: "Tap to unmute" })).toBeNull();
  });

  it("asks for what each control does", () => {
    const { actions, change } = draw(scenes.muted, UPRIGHT);
    press("Unmute");
    expect(actions.setMuted).toHaveBeenLastCalledWith(false);
    change({ muted: false });
    press("Mute");
    expect(actions.setMuted).toHaveBeenLastCalledWith(true);

    press("Picture in picture");
    expect(actions.togglePictureInPicture).toHaveBeenCalledOnce();
    press("Full screen");
    expect(actions.toggleFullScreen).toHaveBeenCalledOnce();

    // One sheet holds the captions and the audio tracks.
    press("Captions");
    press("Audio track");
    expect(vi.mocked(actions.open).mock.calls).toEqual([
      ["captions-audio"],
      ["captions-audio"],
    ]);
    // A control names its panel only while the panel is in the page.
    expect(button("Captions")).not.toHaveAttribute("aria-controls");
    change({ muted: false, open: { panel: "captions-audio" } });
    for (const name of ["Captions", "Audio track"]) {
      expect(button(name)).toHaveAttribute("aria-expanded", "true");
      expect(button(name)).toHaveAttribute("aria-controls", captionsAudioId);
    }
  });

  it("has the way to the guide beside the tabs", () => {
    const { actions } = draw(scenes.muted, UPRIGHT);
    const guide = button("Guide");
    expect(guide).toHaveAttribute("aria-expanded", "false");
    expect(guide).not.toHaveAttribute("aria-controls");
    fireEvent.click(guide);
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("guide");
  });

  it("has nothing of the sideways layout: no top bar, no Channels pill, no drawer", () => {
    draw(scenes.drawerAll, UPRIGHT);
    expect(screen.queryByText("Discord TV")).toBeNull();
    expect(screen.queryByRole("button", { name: "Channels" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The channels are on the page instead.
    expect(channelRows()).toHaveLength(7);
  });

  it("shows only the channels while there is no picture yet", () => {
    draw(scenes.firstVisit, UPRIGHT);
    expect(controlGroup()).toBeNull();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tap to unmute" })).toBeNull();
    expect(channelRows()).toHaveLength(7);
    expect(button("Guide")).toBeVisible();
  });
});

describe("upright: favorites", () => {
  it("opens on the tab the page gives it, Favorites first as drawn (D13)", () => {
    draw(scenes.muted, UPRIGHT);
    expect(names(screen.getAllByRole("tab"))).toEqual([
      "Favorites",
      "All channels",
    ]);
    expect(tab("Favorites")).toHaveAttribute("aria-selected", "true");
  });

  it("lists each favorite: number, title, call sign beneath, a count and a star", () => {
    draw(scenes.muted, UPRIGHT);
    expect(channelRows().map(said)).toEqual([
      "5.1 City Desk Tonight WKLB 1 watching",
      "7.1 Friday Night Football WDTV 3 watching",
      "11.1 Lake Country WPBT 1 watching",
    ]);
    for (const number of ["5.1", "7.1", "11.1"]) {
      const { star } = rowOf(number);
      expect(star).toHaveAccessibleName(`Favorite ${number}`);
      expect(star).toHaveAttribute("aria-pressed", "true");
    }
    expect(rowOf("7.1").main).toHaveAttribute("aria-current", "true");
    expect(rowOf("5.1").main).not.toHaveAttribute("aria-current");
  });

  it("changes channel from a row and takes a favorite out from its star (D15)", () => {
    const { actions } = draw(scenes.muted, UPRIGHT);
    fireEvent.click(rowOf("11.1").main);
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("11.1");
    fireEvent.click(rowOf("5.1").star);
    expect(actions.toggleFavorite).toHaveBeenCalledExactlyOnceWith("5.1");
    expect(actions.tune).toHaveBeenCalledOnce();
  });

  it("moves focus to the star that takes the place of one that has gone", () => {
    const { change } = draw(scenes.muted, UPRIGHT);
    const { remembered } = scenes.muted;
    rowOf("5.1").star.focus();
    change({ remembered: { ...remembered, favorites: ["7.1", "11.1"] } });
    expect(rowOf("7.1").star).toHaveFocus();

    // The last one has nothing after it, so focus goes to the one before.
    rowOf("11.1").star.focus();
    change({ remembered: { ...remembered, favorites: ["7.1"] } });
    expect(rowOf("7.1").star).toHaveFocus();

    change({ remembered: { ...remembered, favorites: [] } });
    expect(tab("Favorites")).toHaveFocus();
  });

  it("leaves focus alone when a row goes while it is somewhere else", () => {
    const { change } = draw(scenes.muted, UPRIGHT);
    const { remembered } = scenes.muted;
    rowOf("5.1").star.focus();
    button("Guide").focus();
    change({ remembered: { ...remembered, favorites: ["7.1", "11.1"] } });
    expect(button("Guide")).toHaveFocus();
  });

  it("asks for the other tab", () => {
    const { actions } = draw(scenes.muted, UPRIGHT);
    fireEvent.click(tab("All channels"));
    expect(actions.setDrawerTab).toHaveBeenCalledExactlyOnceWith("all");
  });

  it("says how to add one when there are none", () => {
    draw(scenes.drawerEmptyFavorites, UPRIGHT);
    expect(screen.getByText("Star a channel to add it here.")).toBeVisible();
    expect(channelRows()).toHaveLength(0);
  });
});

describe("upright: all channels", () => {
  it("lists every channel, with a star to add the ones that are not favorites", () => {
    const { actions } = draw(scenes.playing, UPRIGHT);
    expect(tab("All channels")).toHaveAttribute("aria-selected", "true");
    expect(channelRows().map(said)).toEqual([
      "5.1 City Desk Tonight WKLB 1 watching",
      "7.1 Friday Night Football WDTV 3 watching",
      "9.1 Trivia Night Live WCGO",
      "11.1 Lake Country WPBT 1 watching",
      "20.1 The Long Road WMOV",
      "26.3 The Late Bake Retro",
      "32.1 Northbound WNTH",
    ]);

    const { star } = rowOf("9.1");
    expect(star).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(star);
    expect(actions.toggleFavorite).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("stops Tab on one row and its star, and moves between rows with Up, Down, Home and End", async () => {
    const user = userEvent.setup();
    draw(scenes.playing, UPRIGHT);
    const inList = () =>
      screen.getByRole("list").contains(document.activeElement);

    // From the way to the guide, the last control before the rows.
    act(() => button("Guide").focus());
    await user.tab();
    expect(rowOf("7.1").main).toHaveFocus();
    await user.tab();
    expect(rowOf("7.1").star).toHaveFocus();
    await user.tab();
    expect(inList()).toBe(false);

    await user.tab({ shift: true });
    await user.keyboard("{ArrowDown}");
    expect(rowOf("9.1").star).toHaveFocus();
    await user.tab({ shift: true });
    expect(rowOf("9.1").main).toHaveFocus();
    await user.keyboard("{End}");
    expect(rowOf("32.1").main).toHaveFocus();
    await user.keyboard("{Home}{ArrowUp}");
    expect(rowOf("5.1").main).toHaveFocus();
  });

  it("dims a channel that cannot be watched right now, and still asks for it", () => {
    const { actions } = draw(scenes.drawerUnavailable, UPRIGHT);
    const dimmed = (number: string) =>
      /dimmed/.test(rowOf(number).main.parentElement!.className);
    // 9.1 has nobody on it to join. 7.1 is on screen, and 20.1 can be joined.
    expect(dimmed("9.1")).toBe(true);
    expect(dimmed("7.1")).toBe(false);
    expect(dimmed("20.1")).toBe(false);

    fireEvent.click(rowOf("9.1").main);
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("lists the full lineup, and a channel with no guide data by its name alone", () => {
    draw(scenes.fullLineupDrawer, UPRIGHT);
    expect(channelRows()).toHaveLength(scenes.fullLineupDrawer.channels.length);
    const unlisted = scenes.fullLineupDrawer.channels.find(
      (channel) => channel.number === "55.12",
    );
    expect(unlisted?.now).toBeNull();
    expect(said(rowOf("55.12").main)).toBe(`55.12 ${unlisted?.name}`);
  });
});

describe("upright: logos", () => {
  const logoIn = (row: Element) => row.querySelector("[data-logo]");

  it("puts each channel's logo after its number in the lists, saying nothing the row does not", () => {
    draw(scenes.playing, UPRIGHT);
    const row = rowOf("7.1").main;
    const logo = logoIn(row);
    expect(logo).toHaveAttribute("data-logo", "md");
    expect(logo?.querySelector("img")).toHaveAttribute(
      "src",
      "/logos/wdtv.png",
    );
    expect(logo?.querySelector("img")).toHaveAttribute("alt", "");
    expect(logo?.parentElement?.textContent).toMatch(/^7\.1 /);
  });

  it("puts the call letters in the place of a logo the channel does not have", () => {
    draw(scenes.playing, UPRIGHT);
    expect(logoIn(rowOf("11.1").main)).toHaveTextContent("WPBT");
    expect(logoIn(rowOf("11.1").main)?.querySelector("img")).toBeNull();
  });

  it("puts each channel's logo after its number in the guide, named by it", () => {
    draw(scenes.guideToday, UPRIGHT);
    const first = guideRows()[0]!;
    expect(logoIn(first)).toHaveAttribute("data-logo", "md");
    expect(within(first).getByRole("img", { name: "WKLB" })).toBeVisible();
  });

  it("puts a small logo in the now playing line", () => {
    draw(scenes.playing, UPRIGHT);
    const line = screen.getByText("Live").parentElement;
    expect(line?.querySelector("[data-logo]")).toHaveAttribute(
      "data-logo",
      "sm",
    );
  });
});

describe("upright: the guide", () => {
  it("leaves the picture and takes the page under it", () => {
    draw(scenes.guideToday, UPRIGHT);
    expect(picture()).toBeVisible();
    const guide = dialog("Guide");
    expect(guide).toHaveAttribute("id", GUIDE_SHEET_ID);
    expect(within(guide).getByRole("heading", { name: "Guide" })).toBeVisible();
    // The page under it cannot be reached while it is covered.
    expect(controlGroup()?.parentElement).toHaveAttribute("inert");
  });

  it("lets go of the page under it when it closes", () => {
    const { change } = draw(scenes.guideToday, UPRIGHT);
    change({ open: null });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(controlGroup()?.parentElement).not.toHaveAttribute("inert");
  });

  describe("handing focus back", () => {
    // A browser takes focus off a page as it turns inert, before the guide
    // can note where focus came from. jsdom does not, so here the page is
    // drawn without the guide and focus is taken off by hand.
    function page(covered: boolean) {
      const { channels, viewers, availability, now } = scenes.playing;
      const actions = spies();
      return (
        <PortraitPlayer
          covered={covered}
          chrome={{
            channel: null,
            now,
            watching: 5,
            muted: false,
            volume: 1,
            touch: true,
            controls: "shown",
            open: covered ? "guide" : null,
            actions,
          }}
          list={{
            open: false,
            channels,
            current: "7.1",
            viewers,
            availability,
            favorites: [],
            tab: "all",
            actions,
          }}
        />
      );
    }

    it("returns to the Guide pill when the guide closes", () => {
      const { rerender } = render(page(false));
      button("Guide").focus();
      rerender(page(true));
      button("Guide").blur();
      expect(document.body).toHaveFocus();

      rerender(page(false));
      expect(button("Guide")).toHaveFocus();
    });

    it("takes no focus for the pill when focus was not on it", () => {
      const { rerender } = render(page(false));
      rerender(page(true));
      rerender(page(false));
      expect(document.body).toHaveFocus();
    });

    it("leaves focus that has gone somewhere else where it is", () => {
      const { rerender } = render(page(false));
      button("Guide").focus();
      rerender(page(true));
      tab("All channels").focus();
      rerender(page(false));
      expect(tab("All channels")).toHaveFocus();
    });
  });

  it("closes from its own control", () => {
    const { actions } = draw(scenes.guideToday, UPRIGHT);
    fireEvent.click(
      within(dialog("Guide")).getByRole("button", {
        name: "Close guide",
      }),
    );
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("has the two day tabs, and asks for the other day (D29)", () => {
    const { actions } = draw(scenes.guideToday, UPRIGHT);
    const days = within(dialog("Guide")).getAllByRole("tab");
    expect(names(days)).toEqual(["Today", "Tomorrow"]);
    expect(days[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.click(days[1]!);
    expect(actions.setGuideDay).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("lists what is on now: number over call sign, the title, and what follows", () => {
    draw(scenes.guideToday, UPRIGHT);
    expect(guideRows().map(said)).toEqual([
      "5.1 WKLB City Desk Tonight Until 9:00. Then Market Street",
      "7.1 WDTV Friday Night Football Until 10:00. Then Postgame Report",
      "9.1 WCGO Trivia Night Live Until 9:30. Then The Big Draw",
      "11.1 WPBT Lake Country Until 9:30. Then Concert Hall",
      "20.1 WMOV The Long Road Until 10:00. Then Midnight Train",
      "26.3 Retro The Late Bake Until 9:00. Then Corner Shop",
      "32.1 WNTH Northbound Until 9:00. Then Trail Stories",
    ]);
    const current = within(dialog("Guide")).getByRole("button", {
      current: true,
    });
    expect(said(current)).toMatch(/^7\.1 /);
  });

  it("changes channel from a row", () => {
    const { actions } = draw(scenes.guideToday, UPRIGHT);
    fireEvent.click(within(guideRows()[2]!).getByRole("button"));
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("reads the rows from the guide by the clock, so they move on by themselves", () => {
    const { change } = draw(scenes.guideToday, UPRIGHT);
    change({ now: NOW + 10 * MINUTE });
    expect(said(guideRows()[0]!)).toBe(
      "5.1 WKLB Market Street Until 10:00. Then Evening News at Ten",
    );
  });

  it("leaves out what follows when the guide holds nothing after it", () => {
    const { today } = designGuide;
    draw(
      {
        ...scenes.guideToday,
        open: {
          panel: "guide",
          day: 0,
          window: {
            ...today,
            channels: today.channels.map((row) => ({
              ...row,
              programmes: row.programmes.slice(0, 1),
            })),
          },
        },
      },
      UPRIGHT,
    );
    expect(said(guideRows()[0]!)).toBe("5.1 WKLB City Desk Tonight Until 9:00");
  });

  it("leaves out what does not follow straight on", () => {
    const { today } = designGuide;
    draw(
      {
        ...scenes.guideToday,
        open: {
          panel: "guide",
          day: 0,
          window: {
            ...today,
            // The guide has nothing for the hour after what is on now.
            channels: today.channels.map((row) => ({
              ...row,
              programmes: row.programmes.filter((_, index) => index !== 1),
            })),
          },
        },
      },
      UPRIGHT,
    );
    expect(said(guideRows()[0]!)).toBe("5.1 WKLB City Desk Tonight Until 9:00");
  });

  it("shows a channel the guide holds nothing for by its number and name", () => {
    draw(scenes.fullLineupGuide, UPRIGHT);
    expect(guideRows()).toHaveLength(scenes.fullLineupGuide.channels.length);
    const unlisted = scenes.fullLineupGuide.channels.find(
      (channel) => channel.number === "55.12",
    );
    expect(
      fullGuide.today.channels.find((row) => row.number === "55.12")
        ?.programmes,
    ).toEqual([]);
    const row = guideRows().find((item) => said(item).startsWith("55.12 "));
    expect(said(row!)).toBe(`55.12 ${unlisted?.name}`);
  });

  it("opens with the channel on screen in the middle of the list", () => {
    const boxes = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.matches('[role="list"]')
          ? new DOMRect(0, 300, 350, 500)
          : new DOMRect(0, 1500, 350, 78);
      });
    onTestFinished(() => boxes.mockRestore());

    draw(scenes.fullLineupGuide, UPRIGHT);
    // The middle of the row, 1539, comes to the middle of the list, 550.
    expect(within(dialog("Guide")).getByRole("list").scrollTop).toBe(989);
    expect(document.documentElement.scrollTop).toBe(0);
  });

  it("shows tomorrow as the timeline, swiped sideways", () => {
    const { actions } = draw(scenes.guideTomorrow, UPRIGHT);
    const guide = within(dialog("Guide"));
    expect(guide.getByRole("tab", { name: "Tomorrow" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(guideRows()).toHaveLength(0);

    const timeline = guide.getByRole("grid", { name: "Tomorrow" });
    expect(within(timeline).getAllByRole("rowheader")).toHaveLength(7);
    // Nothing in it is on yet, so nothing in it changes the channel.
    fireEvent.click(within(timeline).getAllByRole("button")[0]!);
    expect(actions.tune).not.toHaveBeenCalled();
  });
});

describe("upright: the captions and audio sheet", () => {
  it("is a sheet over the page that keeps the keyboard until it closes", () => {
    draw(scenes.captionsAudio, UPRIGHT);
    const sheet = dialog("Captions and audio");
    expect(sheet).toHaveAttribute("id", captionsAudioId);
    expect(sheet).toHaveAttribute("aria-modal", "true");
  });

  it("has the menu's two columns, with the track in use marked", () => {
    draw(scenes.captionsAudio, UPRIGHT);
    const sheet = within(dialog("Captions and audio"));
    const column = (name: string) =>
      within(sheet.getByRole("group", { name })).getAllByRole("button");
    expect(names(column("Captions"))).toEqual(["Off", "English", "Spanish"]);
    expect(names(column("Audio"))).toEqual([
      "English",
      "Spanish",
      "Descriptive audio",
    ]);
    expect(column("Captions")[1]).toHaveAttribute("aria-pressed", "true");
    expect(column("Audio")[0]).toHaveAttribute("aria-pressed", "true");
  });

  it("chooses a track and stays open, and closes on Done", () => {
    const { actions } = draw(scenes.captionsAudio, UPRIGHT);
    const sheet = within(dialog("Captions and audio"));
    fireEvent.click(sheet.getByRole("button", { name: "Off" }));
    expect(actions.setCaptionTrack).toHaveBeenCalledExactlyOnceWith(null);
    fireEvent.click(sheet.getByRole("button", { name: "Descriptive audio" }));
    expect(actions.setAudioTrack).toHaveBeenCalledExactlyOnceWith("audio-3");
    expect(actions.close).not.toHaveBeenCalled();

    fireEvent.click(sheet.getByRole("button", { name: "Done" }));
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("closes on Esc", () => {
    const { actions } = draw(scenes.captionsAudio, UPRIGHT);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("is not there until it is opened", () => {
    draw(scenes.playing, UPRIGHT);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("says so when the picture carries no captions", () => {
    draw(scenes.captionsAudioNoCaptions, UPRIGHT);
    const captions = within(dialog("Captions and audio")).getByRole("group", {
      name: "Captions",
    });
    expect(names(within(captions).getAllByRole("button"))).toEqual(["Off"]);
  });
});

describe("sideways", () => {
  const bar = () => within(screen.getByRole("banner"));
  /** The shades and the chrome, which hide together. */
  const layers = () => document.querySelectorAll("[data-controls]");

  it("has the top bar: the wordmark, a plain count, and the two pills (D10, D15)", () => {
    draw(scenes.muted, SIDEWAYS);
    expect(bar().getByText("Discord TV")).toBeVisible();
    expect(bar().getByText("5 watching")).toBeVisible();
    expect(names(bar().getAllByRole("button"))).toEqual(["Channels", "Guide"]);
  });

  it("says what is playing over the picture, with the progress beneath", () => {
    draw(scenes.muted, SIDEWAYS);
    expect(picture()).toBeVisible();
    expect(screen.getByText("7.1 WDTV")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 1, name: "Friday Night Football" }),
    ).toBeVisible();
    expect(
      screen.getByText("Harbor City at Lakeview, until 10:00 PM"),
    ).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Programme progress" }),
    ).toBeVisible();
  });

  it("writes the title at the phone's size", () => {
    draw(scenes.muted, SIDEWAYS);
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      chrome.titleMd!,
    );
  });

  it("has the unmute pill, which reads Tap, and four icon buttons", () => {
    const { actions } = draw(scenes.muted, SIDEWAYS);
    expect(names(controls().getAllByRole("button"))).toEqual([
      "Tap to unmute",
      "Captions",
      "Audio track",
      "Picture in picture",
      "Full screen",
    ]);
    press("Tap to unmute");
    expect(actions.setMuted).toHaveBeenCalledExactlyOnceWith(false);
    press("Picture in picture");
    expect(actions.togglePictureInPicture).toHaveBeenCalledOnce();
    press("Full screen");
    expect(actions.toggleFullScreen).toHaveBeenCalledOnce();
    press("Audio track");
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("captions-audio");
  });

  it("has Mute in place of the pill once the sound is on, and no volume slider", () => {
    const { actions } = draw(scenes.playing, SIDEWAYS);
    expect(names(controls().getAllByRole("button"))[0]).toBe("Mute");
    expect(screen.queryByRole("slider")).toBeNull();
    press("Mute");
    expect(actions.setMuted).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("keeps focus on the sound control when the pill and Mute change places", () => {
    const { change } = draw(scenes.muted, SIDEWAYS);
    button("Tap to unmute").focus();
    change({ muted: false });
    expect(button("Mute")).toHaveFocus();
    change({ muted: true });
    expect(button("Tap to unmute")).toHaveFocus();
  });

  it("opens the drawer from the Channels pill, and closes it from there too", () => {
    const { actions, change } = draw(scenes.playing, SIDEWAYS);
    const channels = () => bar().getByRole("button", { name: "Channels" });
    expect(channels()).toHaveAttribute("aria-expanded", "false");
    expect(channels()).not.toHaveAttribute("aria-controls");
    fireEvent.click(channels());
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("drawer");

    change({ open: { panel: "drawer" } });
    expect(dialog("Channels")).toHaveAttribute("id", CHANNEL_DRAWER_ID);
    expect(channels()).toHaveAttribute("aria-expanded", "true");
    expect(channels()).toHaveAttribute("aria-controls", CHANNEL_DRAWER_ID);
    fireEvent.click(channels());
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("gives the room under the top bar to the drawer", () => {
    draw(scenes.drawerAll, SIDEWAYS);
    expect(within(dialog("Channels")).getAllByRole("listitem")).toHaveLength(7);
    expect(playingBlock()).toHaveAttribute("inert");
    expect(bar().getByRole("button", { name: "Guide" })).toBeVisible();
  });

  it("opens the same guide, under the top bar", () => {
    const { actions } = draw(scenes.guideToday, SIDEWAYS);
    expect(guideRows()).toHaveLength(7);
    expect(playingBlock()).toHaveAttribute("inert");

    const guide = bar().getByRole("button", { name: "Guide" });
    expect(guide).toHaveAttribute("aria-expanded", "true");
    expect(guide).toHaveAttribute("aria-controls", GUIDE_SHEET_ID);
    fireEvent.click(guide);
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("opens the same sheet of captions and audio tracks", () => {
    const { actions } = draw(scenes.captionsAudio, SIDEWAYS);
    const sheet = within(dialog("Captions and audio"));
    const audio = within(sheet.getByRole("group", { name: "Audio" }));
    fireEvent.click(audio.getByRole("button", { name: "Spanish" }));
    expect(actions.setAudioTrack).toHaveBeenCalledExactlyOnceWith("audio-2");
    fireEvent.click(sheet.getByRole("button", { name: "Done" }));
    expect(actions.close).toHaveBeenCalledOnce();
  });

  // The drawer and the guide take a moment to arrive and to leave. What is
  // playing and its shade stay drawn beneath them, the same elements, so
  // that the stylesheet fades them as the panel comes and goes instead of
  // them going and coming back at once.
  describe("while a panel arrives and leaves", () => {
    const bottomShade = () =>
      document.querySelector(`.${landscape.shadeBottom ?? "missing"}`);
    /** Whether what is playing and its shade are each marked as under a panel. */
    const underPanel = () =>
      [playingBlock(), bottomShade()].map((part) =>
        part?.hasAttribute("data-under-panel"),
      );

    it.each([
      ["playing", "drawerAll"],
      ["playing", "guideToday"],
      ["drawerAll", "guideToday"],
    ] as const)(
      "keeps what is playing and its shade from %s to %s and back",
      (from, to) => {
        const { change } = draw(scenes[from], SIDEWAYS);
        const block = playingBlock();
        const shade = bottomShade();
        expect(block).not.toBeNull();
        expect(shade).not.toBeNull();

        change({ open: scenes[to].open });
        expect(playingBlock()).toBe(block);
        expect(bottomShade()).toBe(shade);
        expect(block).toHaveAttribute("inert");
        expect(block).toContainElement(
          screen.getByRole("heading", { level: 1 }),
        );
        expect(underPanel()).toEqual([true, true]);

        change({ open: null });
        expect(playingBlock()).toBe(block);
        expect(bottomShade()).toBe(shade);
        expect(block).not.toHaveAttribute("inert");
        expect(underPanel()).toEqual([false, false]);
      },
    );

    it("leaves only the top bar in reach under a panel", () => {
      draw(scenes.drawerAll, SIDEWAYS);
      const chrome = screen.getByRole("banner").parentElement!;
      expect(
        names(
          within(chrome)
            .getAllByRole("button")
            .filter((control) => !control.closest("[inert]")),
        ),
      ).toEqual(["Channels", "Guide"]);
    });

    it("leaves them in reach with the captions and audio sheet open", () => {
      draw(scenes.captionsAudio, SIDEWAYS);
      expect(playingBlock()).not.toHaveAttribute("inert");
      expect(underPanel()).toEqual([false, false]);
    });

    // The desktop's rule, which PlayerChrome.test.tsx holds to its fade.
    it("is what the stylesheet fades, with the panel, as on the desktop", () => {
      draw(scenes.playing, SIDEWAYS);
      expect(playingBlock()).toHaveClass(chrome.givesWay!);
      expect(bottomShade()).toHaveClass(chrome.givesWay!);
      // Nothing of the phone's own overrides how the shared rule fades them.
      const rules = [...landscapeCss.matchAll(/([^{}]*)\{([^}]*)\}/g)];
      const theirs = rules.filter(([, selector]) =>
        /\.(bottom|shadeBottom)\b/.test(selector!),
      );
      expect(theirs).not.toHaveLength(0);
      for (const [, , body] of theirs) {
        expect(body).not.toMatch(/\b(transition|opacity)\b/);
      }
    });
  });

  it("shows only the top bar while there is no picture yet", () => {
    draw(scenes.firstVisit, SIDEWAYS);
    expect(names(bar().getAllByRole("button"))).toEqual(["Channels", "Guide"]);
    // Nobody is watching, so there is no count to write.
    expect(screen.queryByText(/watching/)).toBeNull();
    expect(controlGroup()).toBeNull();
  });

  describe("when the viewer is still", () => {
    it("asks to hide after a few seconds, and hides", () => {
      vi.useFakeTimers();
      const { actions, change } = draw(scenes.playing, SIDEWAYS);
      vi.advanceTimersByTime(IDLE_MS - 1);
      expect(actions.setControls).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(actions.setControls).toHaveBeenCalledExactlyOnceWith("hidden");

      expect(layers()).toHaveLength(2);
      change({ controls: "hidden" });
      for (const layer of layers()) {
        expect(layer).toHaveAttribute("data-controls", "hidden");
      }
    });

    it("comes back on a tap", () => {
      const { actions } = draw(scenes.idleCaptions, SIDEWAYS);
      fireEvent.click(picture());
      expect(actions.setControls).toHaveBeenCalledExactlyOnceWith("shown");
    });

    it("stays while something is open", () => {
      vi.useFakeTimers();
      const { actions } = draw(scenes.drawerAll, SIDEWAYS);
      vi.advanceTimersByTime(IDLE_MS * 3);
      expect(actions.setControls).not.toHaveBeenCalled();
    });

    it("never asks while the phone is upright, where nothing covers the picture", () => {
      vi.useFakeTimers();
      const { actions } = draw(scenes.playing, UPRIGHT);
      vi.advanceTimersByTime(IDLE_MS * 3);
      expect(actions.setControls).not.toHaveBeenCalled();
    });
  });
});

describe("a stopped picture", () => {
  const playButton = () => screen.queryByRole("button", { name: "Play" });

  it("has no button while the picture plays", () => {
    draw(scenes.playing, UPRIGHT);
    expect(playButton()).toBeNull();
    expect(screen.getByText("Live")).toBeVisible();
  });

  it("upright, has the way to play over the picture and says Paused", () => {
    const { actions } = draw(scenes.playing, UPRIGHT, true);
    const box = picture().closest(`.${phone.picture}`);
    fireEvent.click(
      within(box as HTMLElement).getByRole("button", { name: "Play" }),
    );
    expect(actions.play).toHaveBeenCalledOnce();
    expect(screen.getByText("Paused")).toBeVisible();
    expect(screen.queryByText("Live")).toBeNull();
  });

  it("upright, keeps the invitation to unmute beside it", () => {
    draw(scenes.muted, UPRIGHT, true);
    expect(playButton()).toBeVisible();
    expect(button("Tap to unmute")).toBeVisible();
  });

  it("upright, keeps the button while the guide covers the page under the picture", () => {
    draw(scenes.guideToday, UPRIGHT, true);
    expect(playButton()).toBeVisible();
  });

  it("sideways, has the way to play over the shades and says Paused", () => {
    const { actions } = draw(scenes.playing, SIDEWAYS, true);
    const play = button("Play");
    // Drawn after the shades, which would grey it, and before the chrome.
    const [shades, chrome] = [
      ...document.querySelectorAll(`.${landscape.layer ?? "missing"}`),
    ];
    expect(
      shades!.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      chrome!.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    fireEvent.click(play);
    expect(actions.play).toHaveBeenCalledOnce();
    expect(screen.getByText("Paused")).toBeVisible();
  });

  it.each(["drawerAll", "guideToday"] as const)(
    "sideways, keeps the button back while the panel of %s lies over the picture",
    (name) => {
      draw(scenes[name], SIDEWAYS, true);
      expect(playButton()).toBeNull();
    },
  );

  it("sideways, the controls stay for as long as it is stopped", () => {
    vi.useFakeTimers();
    const { actions } = draw(scenes.playing, SIDEWAYS, true);
    vi.advanceTimersByTime(IDLE_MS * 3);
    expect(actions.setControls).not.toHaveBeenCalled();
  });
});

describe("turning the phone", () => {
  it("keeps the picture where it is, so the video plays on", () => {
    const { change } = draw(scenes.muted, UPRIGHT);
    const before = picture();
    change({}, SIDEWAYS);
    expect(screen.getByRole("banner")).toBeVisible();
    expect(picture()).toBe(before);
    change({}, UPRIGHT);
    expect(screen.queryByRole("banner")).toBeNull();
    expect(picture()).toBe(before);
  });

  it("keeps the guide open as it is", () => {
    const { change } = draw(scenes.guideToday, UPRIGHT);
    const before = dialog("Guide");
    change({}, SIDEWAYS);
    expect(dialog("Guide")).toBe(before);
    expect(picture()).toBeVisible();
  });

  it("keeps the captions and audio sheet open as it is", () => {
    const { change } = draw(scenes.captionsAudio, SIDEWAYS);
    const before = dialog("Captions and audio");
    change({}, UPRIGHT);
    expect(dialog("Captions and audio")).toBe(before);
  });

  describe("keeping the viewer's place", () => {
    const drawerRow = (index: number) => {
      const row = within(dialog("Channels")).getAllByRole("listitem")[index];
      const [main, star] = within(row!).getAllByRole("button");
      return { main: main!, star: star! };
    };
    const barButton = (name: string) =>
      within(screen.getByRole("banner")).getByRole("button", { name });
    const channelsPill = () => barButton("Channels");
    /** Stopped, with the drawer open: the page leaves it open as it turns. */
    const nothingOn: GrantedScene = {
      ...scenes.firstVisit,
      tuning: null,
      open: { panel: "drawer" },
    };

    describe("from the drawer, turned upright", () => {
      it("goes to the row of the channel on screen", () => {
        const { change } = draw(scenes.drawerAll, SIDEWAYS);
        // The drawer opens on the channel on screen.
        expect(drawerRow(1).main).toHaveFocus();
        // The page closes the drawer as the phone turns upright.
        change({ open: null }, UPRIGHT);
        expect(rowOf("7.1").main).toHaveFocus();
      });

      it("goes to the same row, or the same star, when it was on another", () => {
        const { change } = draw(scenes.drawerAll, SIDEWAYS);
        drawerRow(4).main.focus();
        change({}, UPRIGHT);
        expect(rowOf("20.1").main).toHaveFocus();

        change({}, SIDEWAYS);
        drawerRow(5).star.focus();
        change({}, UPRIGHT);
        expect(rowOf("26.3").star).toHaveFocus();
      });

      it("goes to the tab it was on", () => {
        const { change } = draw(scenes.drawerFavorites, SIDEWAYS);
        within(dialog("Channels"))
          .getByRole("tab", { name: "Favorites" })
          .focus();
        change({}, UPRIGHT);
        expect(tab("Favorites")).toHaveFocus();
      });

      it("goes to the row of the channel on screen from the drawer's close control", () => {
        const { change } = draw(scenes.drawerAll, SIDEWAYS);
        button("Close channels").focus();
        change({ open: null }, UPRIGHT);
        expect(rowOf("7.1").main).toHaveFocus();
      });

      it("goes to the first row while nothing is on", () => {
        const { change } = draw(nothingOn, SIDEWAYS);
        button("Close channels").focus();
        change({}, UPRIGHT);
        expect(channelRows()[0]?.querySelector("button")).toHaveFocus();
      });

      it("goes to the tab when the favorites are empty", () => {
        const { change } = draw(scenes.drawerEmptyFavorites, SIDEWAYS);
        button("Close channels").focus();
        change({ open: null }, UPRIGHT);
        expect(tab("Favorites")).toHaveFocus();
      });

      it("goes to the row of the channel on screen from the Channels pill", () => {
        const { change } = draw(scenes.drawerAll, SIDEWAYS);
        channelsPill().focus();
        change({ open: null }, UPRIGHT);
        expect(rowOf("7.1").main).toHaveFocus();
      });
    });

    describe("on a control both layouts draw", () => {
      const both = [
        "Captions",
        "Audio track",
        "Picture in picture",
        "Full screen",
        "Guide",
        "Mute",
      ];

      it.each(both)("keeps it on %s, turned either way", (name) => {
        const { change } = draw(scenes.playing, SIDEWAYS);
        button(name).focus();
        change({}, UPRIGHT);
        expect(button(name)).toHaveFocus();
        change({}, SIDEWAYS);
        expect(button(name)).toHaveFocus();
      });

      it("keeps it on the sound control while muted, whichever looks so", () => {
        const { change } = draw(scenes.muted, SIDEWAYS);
        button("Tap to unmute").focus();
        change({}, UPRIGHT);
        // Upright the invitation over the picture is a second way to unmute.
        expect(button("Unmute")).toHaveFocus();
        change({}, SIDEWAYS);
        expect(button("Tap to unmute")).toHaveFocus();

        change({}, UPRIGHT);
        button("Tap to unmute").focus();
        change({}, SIDEWAYS);
        expect(button("Tap to unmute")).toHaveFocus();
      });
    });

    describe("from the page, turned sideways", () => {
      it("goes to the Channels pill from the list while the drawer is shut", () => {
        const { change } = draw(scenes.playing, UPRIGHT);
        rowOf("9.1").star.focus();
        change({}, SIDEWAYS);
        expect(channelsPill()).toHaveFocus();

        change({}, UPRIGHT);
        tab("All channels").focus();
        change({}, SIDEWAYS);
        expect(channelsPill()).toHaveFocus();
      });

      it("goes to the same row in a drawer that is open, which hands it to the pill on closing", () => {
        // With nothing on, an open drawer is left open as the phone turns.
        const { change } = draw(nothingOn, UPRIGHT);
        rowOf("11.1").main.focus();
        change({}, SIDEWAYS);
        expect(drawerRow(3).main).toHaveFocus();

        change({ open: null }, SIDEWAYS);
        expect(channelsPill()).toHaveFocus();
      });
    });

    it("keeps it on the Guide pill as a drawer that is open comes back", () => {
      const { change } = draw(nothingOn, UPRIGHT);
      button("Guide").focus();
      change({}, SIDEWAYS);
      expect(barButton("Guide")).toHaveFocus();
    });

    it("goes to the guide when it lies over the page upright", () => {
      const { change } = draw(scenes.guideToday, SIDEWAYS);
      barButton("Guide").focus();
      change({}, UPRIGHT);
      expect(dialog("Guide")).toHaveFocus();
    });

    it("leaves focus that is in a part both layouts keep", () => {
      const { change } = draw(scenes.guideToday, SIDEWAYS);
      button("Close guide").focus();
      change({}, UPRIGHT);
      expect(button("Close guide")).toHaveFocus();
    });

    it("takes no focus when the phone had none", () => {
      const { change } = draw(scenes.playing, SIDEWAYS);
      change({}, UPRIGHT);
      expect(document.body).toHaveFocus();
    });

    it("leaves alone focus that was lost before the phone turned", () => {
      const { change } = draw(scenes.muted, UPRIGHT);
      // The invitation over the picture goes once the sound is on.
      button("Tap to unmute").focus();
      change({ muted: false });
      change({ muted: false }, SIDEWAYS);
      expect(document.body).toHaveFocus();
    });

    it("never leaves it on the body, from any control turned either way", () => {
      for (const [scene, from, to] of [
        [scenes.drawerAll, SIDEWAYS, UPRIGHT],
        [scenes.muted, SIDEWAYS, UPRIGHT],
        [scenes.playing, SIDEWAYS, UPRIGHT],
        [scenes.muted, UPRIGHT, SIDEWAYS],
        [scenes.playing, UPRIGHT, SIDEWAYS],
        [nothingOn, UPRIGHT, SIDEWAYS],
        [nothingOn, SIDEWAYS, UPRIGHT],
      ] as const) {
        const { change, unmount } = draw(scene, from);
        const count = document.querySelectorAll("button").length;
        for (let index = 0; index < count; index++) {
          change({}, from);
          const control = document.querySelectorAll("button")[index]!;
          control.focus();
          change({}, to);
          expect(document.activeElement, said(control)).not.toBe(document.body);
        }
        unmount();
      }
    });
  });
});

describe("captions", () => {
  const drawCaption = (size: Size) =>
    draw(
      scenes.playing,
      size,
      false,
      <div data-testid="picture">
        <CaptionBox rows={["AND HE TAKES IT"]} />
      </div>,
    );
  const caption = () => screen.getByText("AND HE TAKES IT").closest("p");

  it("stay on the picture upright, where nothing lies over it", () => {
    drawCaption(UPRIGHT);
    expect(screen.getByTestId("picture")).toContainElement(caption());
  });

  it("lie over the shades sideways, and under the chrome", () => {
    drawCaption(SIDEWAYS);
    expect(screen.getByTestId("picture")).not.toContainElement(caption());
    const layers = Array.from(document.querySelectorAll(`.${landscape.layer}`));
    const layer = caption()?.closest(`.${screenStyles.captions}`);
    expect(layers).toHaveLength(2);
    expect(layer?.previousElementSibling).toBe(layers[0]);
    expect(layer?.nextElementSibling).not.toBeNull();
    expect(
      (layer?.compareDocumentPosition(layers[1]!) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    ["the controls show", scenes.playing, null, true],
    ["the controls are away", scenes.idleCaptions, null, false],
    ["the drawer is open", scenes.playing, "drawer", false],
    ["the guide is open", scenes.playing, "guide", false],
  ] as const)(
    "sideways, are told of the bottom block only while it is in sight (%s)",
    (_, scene, open, given) => {
      const placeBottom = vi.fn<(block: HTMLDivElement | null) => void>();
      render(
        <LandscapeChrome
          channel={scene.channels.find(({ number }) => number === "7.1")!}
          now={scene.now}
          watching={5}
          muted={false}
          volume={1}
          touch
          controls={scene.controls}
          open={open}
          placeBottom={placeBottom}
          actions={spies()}
        />,
      );
      const block = (placeBottom.mock.lastCall?.[0] ??
        null) as HTMLElement | null;
      if (given) expect(block).toHaveClass(landscape.bottom!);
      else expect(block).toBeNull();
    },
  );
});
