import {
  designChannels,
  fullChannels,
  joinableWhenBusy,
  scenes,
  type GrantedScene,
} from "@discord-tv/shared/fixtures";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  CHANNEL_DRAWER_ID,
  ChannelDrawer,
  type ChannelDrawerProps,
} from "./ChannelDrawer";
import { findLogos, Logos } from "../ui";
import { pageKeys } from "../ui/testing";

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

function actions(): ChannelDrawerProps["actions"] {
  return {
    tune: vi.fn(),
    toggleFavorite: vi.fn(),
    setDrawerTab: vi.fn(),
    close: vi.fn(),
  };
}

/** What `PlayerScreen` gives the drawer for a scene. */
function propsFor(scene: GrantedScene): ChannelDrawerProps {
  return {
    open: scene.open?.panel === "drawer",
    channels: scene.channels,
    current: scene.picture?.channel ?? null,
    viewers: scene.viewers,
    availability: scene.availability,
    favorites: scene.remembered.favorites,
    tab: scene.drawerTab,
    actions: actions(),
  };
}

/** Draws the drawer as a scene has it, with some props changed. */
function draw(scene: GrantedScene, changes: Partial<ChannelDrawerProps> = {}) {
  const props = { ...propsFor(scene), ...changes };
  render(<ChannelDrawer {...props} />);
  return props.actions;
}

/** A page that does what the drawer asks of its tabs and stars. */
function Page({ scene }: { scene: GrantedScene }) {
  const props = propsFor(scene);
  const [tab, setTab] = useState(props.tab);
  const [favorites, setFavorites] = useState(props.favorites);
  return (
    <ChannelDrawer
      {...props}
      tab={tab}
      favorites={favorites}
      actions={{
        ...props.actions,
        setDrawerTab: setTab,
        toggleFavorite: (channel) =>
          setFavorites((before) =>
            before.includes(channel)
              ? before.filter((each) => each !== channel)
              : [...before, channel],
          ),
      }}
    />
  );
}

/** A row's own button. Its name starts with the channel number. */
const row = (number: string) =>
  screen.getByRole("button", {
    name: new RegExp(`^${number.replace(".", "\\.")} `),
  });
const star = (number: string) =>
  screen.getByRole("button", { name: `Favorite ${number}` });
const tab = (name: string) => screen.getByRole("tab", { name });
/** The channel numbers of the rows, from the top down. */
const listed = () =>
  screen
    .queryAllByRole("listitem")
    .map((item) => item.textContent.split(" ")[0]);
const isDimmed = (number: string) =>
  /dimmed/.test(row(number).parentElement?.className ?? "");

/** Listens as a page shortcut would, until the test is over. */
describe("the drawer", () => {
  it("is not in the page while it is closed", () => {
    draw(scenes.playing);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is a panel named Channels with two tabs", () => {
    draw(scenes.drawerAll);
    const drawer = screen.getByRole("dialog", { name: "Channels" });
    expect(drawer).toBeVisible();
    expect(drawer).toHaveAttribute("id", CHANNEL_DRAWER_ID);
    expect(screen.getAllByRole("tab").map((each) => each.textContent)).toEqual([
      "All channels",
      "Favorites",
    ]);
  });

  it("shows the tab it is given", () => {
    draw(scenes.drawerAll);
    expect(tab("All channels")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "All channels" })).toBe(
      screen.getByRole("list").closest('[role="tabpanel"]'),
    );
  });

  it("asks for the other tab", async () => {
    const asked = draw(scenes.drawerAll);
    await userEvent.click(tab("Favorites"));
    expect(asked.setDrawerTab).toHaveBeenCalledExactlyOnceWith("favorites");
  });

  it("asks to close from its close control", async () => {
    const asked = draw(scenes.drawerAll);
    await userEvent.click(
      screen.getByRole("button", { name: "Close channels" }),
    );
    expect(asked.close).toHaveBeenCalledOnce();
  });

  it("asks to close on Esc", async () => {
    const asked = draw(scenes.drawerAll);
    await userEvent.keyboard("{Escape}");
    expect(asked.close).toHaveBeenCalledOnce();
  });
});

describe("all channels", () => {
  it("lists every channel in the order it is given", () => {
    draw(scenes.drawerAll);
    expect(listed()).toEqual(
      designChannels.channels.map((channel) => channel.number),
    );
  });

  it("shows what is on and what is next", () => {
    draw(scenes.drawerAll);
    expect(row("5.1")).toHaveAccessibleName(
      /^5\.1 WKLB City Desk Tonight Next at \d{1,2}:\d{2}, Market Street 1 watching$/,
    );
  });

  it("counts who is watching, and says nothing when nobody is", () => {
    draw(scenes.drawerAll);
    expect(row("7.1")).toHaveAccessibleName(/ 3 watching$/);
    expect(row("9.1")).toHaveAccessibleName(/, The Big Draw$/);
  });

  it("marks the channel on screen", () => {
    draw(scenes.drawerAll);
    expect(row("7.1")).toHaveAttribute("aria-current", "true");
    expect(
      screen
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("aria-current")),
    ).toHaveLength(1);
  });

  it("fills the star of a favorite", () => {
    draw(scenes.drawerAll);
    expect(star("5.1")).toHaveAttribute("aria-pressed", "true");
    expect(star("9.1")).toHaveAttribute("aria-pressed", "false");
  });

  it("lists the 85 channels of the full lineup", () => {
    draw(scenes.fullLineupDrawer);
    expect(listed()).toEqual(
      fullChannels.channels.map((channel) => channel.number),
    );
    expect(listed()).toHaveLength(85);
  });

  it("shows a channel with no guide data by its name alone", () => {
    draw(scenes.fullLineupDrawer);
    expect(row("55.12")).toHaveAccessibleName("55.12 EMLW");
  });
});

describe("logos", () => {
  function drawWithLogos(scene: GrantedScene) {
    render(
      <Logos value={findLogos(scene.channels, ({ id }) => `/logos/${id}.png`)}>
        <ChannelDrawer {...propsFor(scene)} />
      </Logos>,
    );
  }
  const logoOf = (number: string) =>
    row(number).querySelector<HTMLElement>("[data-logo]");

  it("puts each logo between the number and what is on, named by the channel", () => {
    drawWithLogos(scenes.drawerAll);
    const logo = logoOf("7.1");
    expect(logo?.querySelector("img")).toHaveAttribute(
      "src",
      "/logos/wdtv.png",
    );
    expect(logo?.parentElement?.textContent).toMatch(/^7\.1 /);
    expect(row("7.1")).toHaveAccessibleName(
      /^7\.1 WDTV Friday Night Football /,
    );
  });

  it("draws a dark logo white", () => {
    drawWithLogos(scenes.drawerAll);
    expect(logoOf("26.3")?.querySelector("img")).toHaveAttribute(
      "data-dark",
      "true",
    );
  });

  it("puts the call letters in the place of a logo the channel does not have", () => {
    drawWithLogos(scenes.drawerAll);
    expect(logoOf("11.1")?.querySelector("img")).toBeNull();
    expect(logoOf("11.1")).toHaveTextContent("WPBT");
    expect(row("11.1")).toHaveAccessibleName(/^11\.1 WPBT Lake Country /);
  });

  it("says the name once for a channel with no guide data", () => {
    drawWithLogos(scenes.fullLineupDrawer);
    expect(row("2.1")).toHaveAccessibleName(/^2\.1 \S+/);
    const unlisted = row("55.12");
    expect(unlisted).toHaveAccessibleName("55.12 EMLW");
  });
});

describe("favorites", () => {
  it("lists only the favorites, in the order of all channels", () => {
    draw(scenes.drawerFavorites, { favorites: ["11.1", "5.1", "7.1"] });
    expect(tab("Favorites")).toHaveAttribute("aria-selected", "true");
    expect(listed()).toEqual(["5.1", "7.1", "11.1"]);
  });

  it("leaves out a favorite that is no longer a channel", () => {
    draw(scenes.drawerFavorites, { favorites: ["5.1", "99.9"] });
    expect(listed()).toEqual(["5.1"]);
  });

  it("says what to do when there are none", () => {
    draw(scenes.drawerEmptyFavorites);
    expect(screen.getByText("Star a channel to add it here.")).toBeVisible();
    expect(listed()).toEqual([]);
  });

  it("says nothing on the other tab", () => {
    draw(scenes.drawerEmptyFavorites, { tab: "all" });
    expect(screen.queryByText(/Star a channel/)).not.toBeInTheDocument();
  });
});

describe("when only some channels can be watched", () => {
  it("dims the others and explains nothing", () => {
    draw(scenes.drawerUnavailable);
    const dimmed = designChannels.channels
      .map((channel) => channel.number)
      .filter(isDimmed);
    expect(dimmed).toEqual(["9.1", "26.3", "32.1"]);
    expect(joinableWhenBusy).not.toContain("9.1");
    expect(row("9.1")).toHaveAccessibleName(
      /^9\.1 WCGO Trivia Night Live Next at [\d:]+, The Big Draw$/,
    );
  });

  it("still asks to tune a dimmed channel, which is how its prompt opens", async () => {
    const asked = draw(scenes.drawerUnavailable);
    await userEvent.click(row("9.1"));
    expect(asked.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("never dims the channel on screen", () => {
    draw(scenes.drawerUnavailable, {
      availability: { anyChannel: false, joinable: [] },
    });
    expect(isDimmed("7.1")).toBe(false);
    expect(isDimmed("5.1")).toBe(true);
  });

  it("dims nothing when any channel can be watched", () => {
    draw(scenes.drawerAll);
    expect(
      designChannels.channels.filter((channel) => isDimmed(channel.number)),
    ).toEqual([]);
  });
});

describe("rows and stars", () => {
  it("asks to tune the channel of the row that is chosen", async () => {
    const asked = draw(scenes.drawerAll);
    await userEvent.click(row("11.1"));
    expect(asked.tune).toHaveBeenCalledExactlyOnceWith("11.1");
    expect(asked.toggleFavorite).not.toHaveBeenCalled();
  });

  it("asks to change the favorite whose star is pressed", async () => {
    const asked = draw(scenes.drawerAll);
    await userEvent.click(star("9.1"));
    await userEvent.click(star("5.1"));
    expect(vi.mocked(asked.toggleFavorite).mock.calls).toEqual([
      ["9.1"],
      ["5.1"],
    ]);
    expect(asked.tune).not.toHaveBeenCalled();
  });
});

describe("by keyboard", () => {
  it("starts on the channel on screen", () => {
    draw(scenes.drawerAll);
    expect(row("7.1")).toHaveFocus();
  });

  it("starts on the first row when the channel on screen is not listed", () => {
    draw(scenes.drawerAll, { current: null });
    expect(row("5.1")).toHaveFocus();
  });

  it("starts on the panel when there is no row", () => {
    draw(scenes.drawerEmptyFavorites);
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("stops Tab on the tabs, the close control, one row and its star", async () => {
    const user = userEvent.setup();
    draw(scenes.fullLineupDrawer);
    expect(row("5.1")).toHaveFocus();

    await user.tab({ shift: true });
    expect(
      screen.getByRole("button", { name: "Close channels" }),
    ).toHaveFocus();
    await user.tab({ shift: true });
    expect(tab("All channels")).toHaveFocus();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(star("5.1")).toHaveFocus();
    // The other 84 rows are reached with the arrow keys, so Tab leaves the list.
    await user.tab();
    expect(screen.getByRole("list")).not.toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("changes tab with Left and Right", async () => {
    const user = userEvent.setup();
    render(<Page scene={scenes.drawerAll} />);
    await user.tab({ shift: true });
    await user.tab({ shift: true });

    await user.keyboard("{ArrowRight}");
    expect(tab("Favorites")).toHaveFocus();
    expect(tab("Favorites")).toHaveAttribute("aria-selected", "true");
    expect(listed()).toEqual(["5.1", "7.1", "11.1"]);
    await user.keyboard("{ArrowLeft}");
    expect(tab("All channels")).toHaveFocus();
    expect(listed()).toHaveLength(designChannels.channels.length);
  });

  it("moves through the rows with Up, Down, Home and End", async () => {
    const user = userEvent.setup();
    draw(scenes.drawerAll);

    await user.keyboard("{ArrowDown}");
    expect(row("9.1")).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(row("5.1")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(row("5.1")).toHaveFocus();
    await user.keyboard("{End}");
    expect(row("32.1")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(row("32.1")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(row("5.1")).toHaveFocus();
  });

  it("reaches the last of the 85 channels", async () => {
    const user = userEvent.setup();
    draw(scenes.fullLineupDrawer);
    const last = fullChannels.channels.at(-1)!.number;

    await user.keyboard("{End}");
    expect(row(last)).toHaveFocus();
    await user.tab();
    expect(star(last)).toHaveFocus();
  });

  it("moves from star to star, and Tab follows the row focus is on", async () => {
    const user = userEvent.setup();
    draw(scenes.drawerAll);

    await user.keyboard("{ArrowDown}");
    await user.tab();
    expect(star("9.1")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(star("11.1")).toHaveFocus();
    await user.tab({ shift: true });
    expect(row("11.1")).toHaveFocus();
  });

  it("chooses a row with Enter and a star with Space", async () => {
    const user = userEvent.setup();
    const asked = draw(scenes.drawerAll);

    await user.keyboard("{ArrowDown}{Enter}");
    expect(asked.tune).toHaveBeenCalledExactlyOnceWith("9.1");
    await user.tab();
    await user.keyboard(" ");
    expect(asked.toggleFavorite).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("keeps the keys it uses from the page, and no others", async () => {
    const user = userEvent.setup();
    const onPageKey = pageKeys();
    draw(scenes.drawerAll);

    await user.keyboard("{ArrowDown}{ArrowUp}{Home}{End}");
    // At either end of the list the key is still the list's.
    await user.keyboard("{ArrowDown}");
    expect(onPageKey).not.toHaveBeenCalled();

    await user.keyboard("m");
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(
      onPageKey.mock.calls.map(([event]) => (event as KeyboardEvent).key),
    ).toEqual(["m", "Alt", "ArrowUp"]);
    expect(row("32.1")).toHaveFocus();
  });

  it("keeps focus on a star that is pressed", async () => {
    const user = userEvent.setup();
    render(<Page scene={scenes.drawerAll} />);

    await user.tab();
    await user.keyboard("{Enter}");
    expect(star("7.1")).toHaveAttribute("aria-pressed", "false");
    expect(star("7.1")).toHaveFocus();
    expect(listed()).toHaveLength(designChannels.channels.length);
  });

  it("moves focus to the next star when a favorite leaves the Favorites tab", async () => {
    const user = userEvent.setup();
    render(<Page scene={scenes.drawerFavorites} />);
    expect(listed()).toEqual(["5.1", "7.1", "11.1"]);

    await user.tab();
    expect(star("7.1")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(listed()).toEqual(["5.1", "11.1"]);
    expect(star("11.1")).toHaveFocus();

    // The last row has no star below it, so focus goes to the one above.
    await user.keyboard("{Enter}");
    expect(listed()).toEqual(["5.1"]);
    expect(star("5.1")).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByText("Star a channel to add it here.")).toBeVisible();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("moves focus to the next row when the one it is on leaves the list", () => {
    // As when a page shortcut takes the channel on screen out of the favorites.
    const props = propsFor(scenes.drawerFavorites);
    const { rerender } = render(<ChannelDrawer {...props} />);
    expect(row("7.1")).toHaveFocus();

    rerender(<ChannelDrawer {...props} favorites={["5.1", "11.1"]} />);
    expect(row("11.1")).toHaveFocus();
  });

  it("leaves focus alone when it is not in the list", async () => {
    const user = userEvent.setup();
    const props = propsFor(scenes.drawerFavorites);
    const { rerender } = render(<ChannelDrawer {...props} />);
    await user.click(document.body);
    expect(document.body).toHaveFocus();

    rerender(<ChannelDrawer {...props} favorites={["5.1", "11.1"]} />);
    expect(document.body).toHaveFocus();
  });

  it("presses a star once however long Enter is held", async () => {
    const user = userEvent.setup();
    render(<Page scene={scenes.drawerFavorites} />);
    await user.keyboard("{Home}");
    await user.tab();
    expect(star("5.1")).toHaveFocus();

    await user.keyboard("{Enter>4/}");
    expect(listed()).toEqual(["7.1", "11.1"]);
    expect(star("7.1")).toHaveFocus();
  });

  it("starts each tab's list afresh", async () => {
    const user = userEvent.setup();
    render(<Page scene={scenes.drawerAll} />);

    // 5.1 is on both tabs, and the new list still starts on the channel on
    // screen.
    await user.keyboard("{Home}");
    expect(row("5.1")).toHaveFocus();
    await user.click(tab("Favorites"));
    await user.tab();
    await user.tab();
    expect(row("7.1")).toHaveFocus();
  });
});

describe("with a long list", () => {
  /**
   * Lays the page out as a browser would: jsdom gives every box no size. The
   * box that scrolls shows 600px from 100 down, and every other box is a row
   * at `rowTop`.
   */
  function layOut(rowTop: number) {
    const boxes = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.matches("[data-scroller]")
          ? new DOMRect(0, 100, 380, 600)
          : new DOMRect(0, rowTop, 380, 72);
      });
    onTestFinished(() => boxes.mockRestore());
  }

  /** The drawer inside a box that scrolls, as the one in `ui/` is. */
  function drawScrolling(scene: GrantedScene, live = false) {
    const props = propsFor(scene);
    const drawn = (changes: Partial<ChannelDrawerProps> = {}) => (
      <div data-scroller style={{ overflowY: "auto" }}>
        {live ? (
          <Page scene={scene} />
        ) : (
          <ChannelDrawer {...props} {...changes} />
        )}
      </div>
    );
    const { rerender } = render(drawn());
    return {
      scroller: document.querySelector("[data-scroller]")!,
      change: (changes: Partial<ChannelDrawerProps>) =>
        rerender(drawn(changes)),
    };
  }

  it("brings the channel on screen to the middle of the list", () => {
    layOut(1500);
    const { scroller } = drawScrolling(scenes.fullLineupDrawer);
    // The middle of the row, 1536, comes to the middle of the box, 400.
    expect(scroller.scrollTop).toBe(1136);
  });

  it("does so again when the tab changes", async () => {
    layOut(1500);
    const { scroller } = drawScrolling(scenes.fullLineupDrawer, true);
    scroller.scrollTop = 0;

    await userEvent.click(tab("Favorites"));
    expect(scroller.scrollTop).toBe(1136);
  });

  it("starts a tab at the top when the channel on screen is not on it", async () => {
    layOut(1500);
    const { scroller } = drawScrolling(scenes.fullLineupDrawer, true);
    await userEvent.click(star("5.1"));
    expect(scroller.scrollTop).toBe(1136);

    await userEvent.click(tab("Favorites"));
    expect(listed()).not.toContain("5.1");
    expect(scroller.scrollTop).toBe(0);
  });

  it("follows the channel on screen when it changes to a row out of view", () => {
    layOut(1500);
    const { scroller, change } = drawScrolling(scenes.fullLineupDrawer);
    scroller.scrollTop = 0;

    change({ current: "68.1" });
    expect(scroller.scrollTop).toBe(1136);
  });

  it("stays put when the channel on screen changes to a row in view", () => {
    layOut(600);
    const { scroller, change } = drawScrolling(scenes.fullLineupDrawer);
    expect(scroller.scrollTop).toBe(236);

    change({ current: "5.2" });
    expect(scroller.scrollTop).toBe(236);
  });

  it("stays put when something else changes", () => {
    layOut(1500);
    const { scroller, change } = drawScrolling(scenes.fullLineupDrawer);
    scroller.scrollTop = 0;

    change({ viewers: { "5.1": 3 } });
    expect(scroller.scrollTop).toBe(0);
  });

  it("leaves the page where it is when nothing scrolls", () => {
    layOut(1500);
    render(<ChannelDrawer {...propsFor(scenes.fullLineupDrawer)} />);
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);
  });
});
