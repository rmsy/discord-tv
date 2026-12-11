import {
  designChannels,
  designGuide,
  fullChannels,
  fullGuide,
  MINUTE,
  NOW,
} from "@discord-tv/shared/fixtures";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findLogos, Logos } from "../ui";
import { stubAnimations } from "../ui/testing";
import { GUIDE_SHEET_ID, GuideSheet, type GuideSheetProps } from "./GuideSheet";

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

afterEach(() => vi.restoreAllMocks());

const actions = () => ({
  tune: vi.fn(),
  setGuideDay: vi.fn(),
  close: vi.fn(),
});

/**
 * The sheet as the scene `guideToday` has it, with some things changed.
 * `wrapper` goes around it, as a page's `Logos` does.
 */
function sheet(
  changes: Partial<GuideSheetProps> = {},
  wrapper?: (props: { children: ReactNode }) => ReactNode,
) {
  const props: GuideSheetProps = {
    guide: { day: 0, window: designGuide.today },
    channels: designChannels.channels,
    current: "7.1",
    now: NOW,
    actions: actions(),
    ...changes,
  };
  return { props, ...render(<GuideSheet {...props} />, { wrapper }) };
}

const tomorrow = { day: 1, window: designGuide.tomorrow };
const fullLineup = {
  guide: { day: 0, window: fullGuide.today },
  channels: fullChannels.channels,
  current: "5.1",
};

const grid = () => screen.getByRole("grid");
const programmes = () => within(grid()).getAllByRole("button");
const programme = (title: string) =>
  within(grid()).getByRole("button", { name: new RegExp(`^${title}, `) });
function row(name: string): HTMLElement {
  const header = screen.getByRole("rowheader", { name });
  const row = header.closest<HTMLElement>('[role="row"]');
  if (!row) throw new Error(`${name} is not in a row`);
  return row;
}
/** The line that marks the present. */
const present = () => grid().querySelector<HTMLElement>("[data-present]");
/** The times along the axis, which is the first thing in the grid. */
const times = () => [
  ...(grid().firstElementChild?.querySelectorAll<HTMLElement>("span") ?? []),
];

/** A measure along the timeline that the sheet hands its stylesheet. */
function measure(element: HTMLElement | null, name: string): number {
  const slots = element?.style.getPropertyValue(name);
  if (!slots) throw new Error(`Nothing sets ${name}`);
  return Number(slots);
}

/** Where a programme's cell sits, in half hours from the window's start. */
function place(button: HTMLElement) {
  const cell = button.closest<HTMLElement>('[role="gridcell"]');
  return { start: measure(cell, "--start"), span: measure(cell, "--span") };
}

function last(buttons: HTMLElement[]): HTMLElement {
  const button = buttons.at(-1);
  if (!button) throw new Error("There are no programmes");
  return button;
}

const focused = () => document.activeElement?.getAttribute("aria-label");
function press(key: string, modifiers: { altKey?: boolean } = {}) {
  if (!document.activeElement) throw new Error("Nothing has focus");
  return fireEvent.keyDown(document.activeElement, { key, ...modifiers });
}

it("draws nothing while it is closed", () => {
  const { container } = sheet({ guide: null });
  expect(container).toBeEmptyDOMElement();
});

describe("while it slides away", () => {
  it("still shows the day it was on, with its rows, until it has gone", () => {
    const animations = stubAnimations();
    animations.fadeOnLeaving(200);
    const { props, rerender } = sheet({ guide: tomorrow });
    const titles = programmes().map((button) => button.textContent);
    rerender(<GuideSheet {...props} guide={null} />);

    // It is out of reach while it leaves, so it is asked for as hidden.
    const dialog = screen.getByRole("dialog", { name: "Guide", hidden: true });
    expect(dialog).toHaveAttribute("data-leaving");
    const leaving = within(dialog);
    expect(
      leaving.getByRole("heading", { name: "Guide", hidden: true }),
    ).toBeInTheDocument();
    expect(
      leaving.getByRole("tab", { name: "Tomorrow", hidden: true }),
    ).toHaveAttribute("aria-selected", "true");
    const day = within(
      leaving.getByRole("grid", { name: "Tomorrow", hidden: true }),
    );
    expect(day.getAllByRole("rowheader", { hidden: true })).toHaveLength(7);
    expect(
      day
        .getAllByRole("button", { hidden: true })
        .map((button) => button.textContent),
    ).toEqual(titles);

    animations.end(dialog);
    expect(dialog).not.toBeInTheDocument();
  });
});

describe("the heading", () => {
  it('says "Guide" and shows the time', () => {
    sheet();
    const dialog = screen.getByRole("dialog", { name: "Guide" });
    // The control that opens it names it in `aria-controls`.
    expect(dialog).toHaveAttribute("id", GUIDE_SHEET_ID);
    expect(
      within(dialog).getByRole("heading", { name: "Guide" }),
    ).toBeVisible();
    expect(dialog).toHaveTextContent("8:52 PM");
  });

  it('closes on "Close guide"', async () => {
    const { props } = sheet();
    await userEvent.click(screen.getByRole("button", { name: "Close guide" }));
    expect(props.actions.close).toHaveBeenCalledOnce();
  });

  it("closes on Esc", async () => {
    const { props } = sheet();
    await userEvent.keyboard("{Escape}");
    expect(props.actions.close).toHaveBeenCalledOnce();
  });
});

describe("the day tabs", () => {
  it('are "Today" and "Tomorrow", with the day shown selected', () => {
    sheet();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Today", "Tomorrow"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel", { name: "Today" })).toContainElement(
      grid(),
    );
  });

  it("ask for the day that is chosen", async () => {
    const { props } = sheet();
    await userEvent.click(screen.getByRole("tab", { name: "Tomorrow" }));
    expect(props.actions.setGuideDay).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("ask for today from tomorrow", async () => {
    const { props } = sheet({ guide: tomorrow });
    expect(screen.getByRole("tab", { name: "Tomorrow" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(screen.getByRole("tab", { name: "Today" }));
    expect(props.actions.setGuideDay).toHaveBeenCalledExactlyOnceWith(0);
  });
});

describe("today", () => {
  it("marks the half hours from the start of the window", () => {
    sheet();
    // As the canvas writes them: the whole window is in the evening.
    expect(times().map((time) => time.textContent)).toEqual([
      "8:30",
      "9:00",
      "9:30",
      "10:00",
      "10:30",
      "11:00",
      "11:30",
    ]);
    expect(times().map((time) => measure(time, "--start"))).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it("has a row for each channel, named by its number and station", () => {
    sheet();
    expect(
      screen
        .getAllByRole("rowheader")
        .map((header) => header.textContent.trim()),
    ).toEqual([
      "5.1 WKLB",
      "7.1 WDTV",
      "9.1 WCGO",
      "11.1 WPBT",
      "20.1 WMOV",
      "26.3 Retro",
      "32.1 WNTH",
    ]);
    expect(
      within(row("9.1 WCGO"))
        .getAllByRole("button")
        .slice(0, 3)
        .map((button) => button.textContent),
    ).toEqual(["Trivia Night Live", "The Big Draw", "Late Edition"]);
  });

  it("sizes each programme by how long it runs", () => {
    sheet();
    // An hour from 9:00 PM, in a window that opens at 8:30 PM.
    expect(place(programme("Market Street"))).toEqual({ start: 1, span: 2 });
    expect(place(programme("The Big Draw"))).toEqual({ start: 2, span: 2 });
    expect(place(programme("Late Edition"))).toEqual({ start: 4, span: 1 });
  });

  it("draws only the part of a programme that is inside the window", () => {
    sheet();
    // Kick off was at 7:00 PM. The name still says so.
    const football = programme("Friday Night Football");
    expect(place(football)).toEqual({ start: 0, span: 3 });
    expect(football).toHaveAccessibleName(
      /^Friday Night Football, 7:00\sPM to 10:00\sPM$/,
    );
    // The last programme of the day runs past midnight.
    const late = last(within(row("7.1 WDTV")).getAllByRole("button"));
    expect(place(late)).toEqual({ start: 6, span: 1 });
    expect(late).toHaveAccessibleName(/, 11:30\sPM to 12:30\sAM$/);
  });

  it("marks what is on now, and the programme on screen apart from the rest", () => {
    sheet();
    const onNow = programmes().filter((button) => "onNow" in button.dataset);
    expect(onNow.map((button) => button.textContent)).toEqual([
      "City Desk Tonight",
      "Friday Night Football",
      "Trivia Night Live",
      "Lake Country",
      "The Long Road",
      "The Late Bake",
      "Northbound",
    ]);
    expect(
      programmes().filter((button) => button.hasAttribute("aria-current")),
    ).toEqual([programme("Friday Night Football")]);
  });

  it("marks no programme as on screen while there is no picture", () => {
    sheet({ current: null });
    expect(programme("Friday Night Football")).not.toHaveAttribute(
      "aria-current",
    );
    expect(programme("Friday Night Football")).toHaveAttribute("data-on-now");
  });
});

describe("the line that marks the present", () => {
  const { from } = designGuide.today;
  const at = () => measure(present(), "--at");

  it("is 22 minutes into the window at 8:52 PM", () => {
    sheet();
    expect(at()).toBeCloseTo(22 / 30);
  });

  it("moves with the clock", () => {
    const { props, rerender } = sheet({ now: from });
    expect(at()).toBe(0);
    rerender(<GuideSheet {...props} now={from + 75 * MINUTE} />);
    expect(at()).toBe(2.5);
    // What is on now follows it.
    expect(programme("Market Street")).toHaveAttribute("data-on-now");
    expect(programme("City Desk Tonight")).not.toHaveAttribute("data-on-now");
  });

  it("is not drawn outside the window", () => {
    const { props, rerender } = sheet({ now: from - 1 });
    expect(present()).toBeNull();
    rerender(<GuideSheet {...props} now={designGuide.today.to} />);
    expect(present()).toBeNull();
  });
});

describe("tomorrow", () => {
  it("shows the whole day from midnight", () => {
    sheet({ guide: tomorrow });
    expect(screen.getByRole("tabpanel", { name: "Tomorrow" })).toContainElement(
      screen.getByRole("grid", { name: "Tomorrow" }),
    );
    // A whole day has a 7:00 in the morning and another in the evening.
    expect(times()).toHaveLength(48);
    expect(times()[0]).toHaveTextContent("12:00 AM");
    expect(times()[14]).toHaveTextContent("7:00 AM");
    expect(times()[38]).toHaveTextContent("7:00 PM");
    expect(times()[47]).toHaveTextContent("11:30 PM");
  });

  it("has nothing on now and no line for the present", () => {
    sheet({ guide: tomorrow });
    expect(present()).toBeNull();
    for (const button of programmes()) {
      expect(button).not.toHaveAttribute("data-on-now");
      expect(button).not.toHaveAttribute("aria-current");
    }
  });

  it("ends a row where the guide ends", () => {
    sheet({ guide: { day: 1, window: designGuide.tomorrowCutShort } });
    const ends = screen.getAllByRole("row").map((row) => {
      const { start, span } = place(last(within(row).getAllByRole("button")));
      return start + span;
    });
    // The guide stops at 9:00 PM, which is 42 half hours into the day.
    expect(Math.max(...ends)).toBe(42);
    expect(Math.min(...ends)).toBeLessThan(42);
  });
});

describe("a programme with only a minute or two in the window", () => {
  const { from } = designGuide.today;
  /** A programme from `start` to `end`, in minutes from 8:30 PM. */
  const at = (title: string, start: number, end: number) => ({
    title,
    subtitle: null,
    startsAt: from + start * MINUTE,
    endsAt: from + end * MINUTE,
  });
  // 11.1 runs a minute behind: what began at 8:00 PM ends at 8:31, and a
  // two minute filler comes late in the evening.
  const window = {
    ...designGuide.today,
    channels: designGuide.today.channels.map((row) =>
      row.number === "11.1"
        ? {
            ...row,
            programmes: [
              at("Tail End", -30, 1),
              at("Eternally Yours", 1, 31),
              at("Ghosts", 31, 200),
              at("Filler", 200, 202),
              at("Late Show", 202, 240),
            ],
          }
        : row,
    ),
  };
  const shortSheet = (changes: Partial<GuideSheetProps> = {}) =>
    sheet({ guide: { day: 0, window }, ...changes });

  it("is not drawn, and what follows is drawn whole at its own time", () => {
    shortSheet();
    const titles = within(row("11.1 WPBT"))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label")?.split(",")[0]);
    expect(titles).toEqual(["Eternally Yours", "Ghosts", "Late Show"]);
    expect(place(programme("Eternally Yours"))).toEqual({
      start: 1 / 30,
      span: 1,
    });
    expect(place(programme("Ghosts")).start).toBeCloseTo(31 / 30);
  });

  it("is never where the keyboard goes", () => {
    shortSheet({ current: "11.1" });
    expect(programme("Eternally Yours")).toHaveFocus();
    press("Home");
    expect(programme("Eternally Yours")).toHaveFocus();
    press("End");
    press("ArrowLeft");
    expect(focused()).toMatch(/^Ghosts, /);
  });

  it("hands choosing its channel to the next programme while it is on", async () => {
    // At 8:30 PM the minute that is left is what is on.
    const { props } = shortSheet({ current: "11.1", now: from });
    expect(
      within(row("11.1 WPBT")).queryByRole("button", { name: /^Tail End/ }),
    ).toBeNull();
    const next = programme("Eternally Yours");
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute("data-on-now");
    expect(next).toHaveAttribute("aria-current", "true");
    expect(next).not.toHaveAttribute("aria-disabled");
    await userEvent.click(next);
    expect(props.actions.tune).toHaveBeenCalledWith("11.1");
  });

  it("is passed over by Up and Down from what is on now", () => {
    shortSheet({ current: "9.1", now: from });
    expect(programme("Trivia Night Live")).toHaveFocus();
    press("ArrowDown");
    expect(focused()).toMatch(/^Eternally Yours, /);
  });
});

describe("a channel with no guide data", () => {
  it("has its row, with no programmes in it", () => {
    sheet(fullLineup);
    expect(screen.getAllByRole("row")).toHaveLength(85);
    const empty = row("55.12 EMLW");
    expect(within(empty).queryByRole("gridcell")).toBeNull();
    expect(within(empty).queryByRole("button")).toBeNull();
  });

  it("is named by its number alone when the channel list does not have it", () => {
    sheet({ channels: [] });
    expect(screen.getAllByRole("rowheader")[0]).toHaveTextContent(/^5\.1$/);
  });
});

describe("logos", () => {
  const sheetWithLogos = () =>
    sheet({}, ({ children }) => (
      <Logos
        value={findLogos(designChannels.channels, ({ id }) => `/${id}.png`)}
      >
        {children}
      </Logos>
    ));

  it("puts the logo after the number, in place of the call letters", () => {
    sheetWithLogos();
    const header = screen.getByRole("rowheader", { name: "7.1 WDTV" });
    expect(within(header).getByRole("img", { name: "WDTV" })).toHaveAttribute(
      "src",
      "/wdtv.png",
    );
    expect(header).toHaveTextContent(/^7\.1$/);
  });

  it("draws a dark logo white", () => {
    sheetWithLogos();
    expect(screen.getByRole("img", { name: "Retro" })).toHaveAttribute(
      "data-dark",
      "true",
    );
  });

  it("keeps the call letters of a channel with no logo", () => {
    sheetWithLogos();
    const header = screen.getByRole("rowheader", { name: "11.1 WPBT" });
    expect(within(header).queryByRole("img")).toBeNull();
    expect(header).toHaveTextContent("11.1 WPBT");
  });
});

describe("choosing a programme", () => {
  it("asks to tune its channel when it is on now", async () => {
    const { props } = sheet();
    await userEvent.click(programme("City Desk Tonight"));
    expect(props.actions.tune).toHaveBeenCalledExactlyOnceWith("5.1");
  });

  it("does nothing when it is on later", async () => {
    const { props } = sheet();
    expect(programme("Market Street")).toHaveAttribute("aria-disabled", "true");
    expect(programme("City Desk Tonight")).not.toHaveAttribute("aria-disabled");
    await userEvent.click(programme("Market Street"));
    expect(props.actions.tune).not.toHaveBeenCalled();
    expect(props.actions.close).not.toHaveBeenCalled();
  });

  it("does nothing when it is over", async () => {
    const { props } = sheet({ now: NOW + 30 * MINUTE });
    await userEvent.click(programme("City Desk Tonight"));
    expect(props.actions.tune).not.toHaveBeenCalled();
  });

  it("works from the keyboard", async () => {
    const { props } = sheet();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(props.actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });
});

describe("the keyboard", () => {
  const stops = () =>
    programmes().filter((button) => button.getAttribute("tabindex") === "0");

  it("starts on what is on now on the channel on screen", () => {
    sheet();
    expect(programme("Friday Night Football")).toHaveFocus();
    expect(stops()).toEqual([programme("Friday Night Football")]);
  });

  it("starts on the next channel when the one on screen has no programmes", () => {
    sheet({ ...fullLineup, current: "55.12" });
    expect(row("58.1 TBN HD")).toContainElement(
      document.activeElement as HTMLElement,
    );
    expect(document.activeElement).toHaveAttribute("data-on-now");
  });

  it("moves along a channel with Left, Right, Home and End", () => {
    sheet();
    press("ArrowRight");
    expect(focused()).toMatch(/^Postgame Report, /);
    press("ArrowRight");
    expect(focused()).toMatch(/^Evening News, /);
    press("Home");
    expect(focused()).toMatch(/^Friday Night Football, /);
    press("End");
    expect(focused()).toMatch(/ to 12:30\sAM$/);
  });

  it("makes the programme it moves to the one Tab comes back to", () => {
    sheet();
    press("ArrowRight");
    expect(stops()).toEqual([programme("Postgame Report")]);
  });

  it("scrolls the grid as far as it takes to show the programme it moves to", () => {
    sheet();
    const view = grid().parentElement;
    if (!view) throw new Error("The grid is not in a scroller");
    // jsdom lays nothing out, so the test says where things are: a view 400
    // wide and 300 high, and each programme 300 wide in a row of 62.
    const places = new Map<Element, [left: number, top: number]>([
      [programme("Postgame Report"), [350, 100]],
      [programme("The Big Draw"), [150, 280]],
      [programme("Trivia Night Live"), [50, 280]],
    ]);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this === view) return new DOMRect(0, 0, 400, 300);
        const [left, top] = places.get(this) ?? [0, 0];
        return new DOMRect(
          left - view.scrollLeft,
          top - view.scrollTop,
          300,
          62,
        );
      },
    );

    // Its end is 250 past the right edge.
    press("ArrowRight");
    expect([view.scrollLeft, view.scrollTop]).toEqual([250, 0]);
    // Down a row: its start is now 100 before the left edge, its foot 42 below.
    press("ArrowDown");
    expect(focused()).toMatch(/^The Big Draw, /);
    expect([view.scrollLeft, view.scrollTop]).toEqual([150, 42]);
    // Nothing moves for what is already in view.
    view.scrollLeft = 0;
    press("ArrowLeft");
    expect(focused()).toMatch(/^Trivia Night Live, /);
    expect([view.scrollLeft, view.scrollTop]).toEqual([0, 42]);
  });

  it("keeps to one time while it moves up and down", () => {
    sheet();
    programme("Postgame Report").focus();
    // 10:00 PM. The programmes passed on the way start earlier.
    for (const title of ["The Big Draw", "Concert Hall", "Midnight Train"]) {
      press("ArrowDown");
      expect(focused()).toMatch(new RegExp(`^${title}, `));
    }
    for (const title of ["Concert Hall", "The Big Draw", "Postgame Report"]) {
      press("ArrowUp");
      expect(focused()).toMatch(new RegExp(`^${title}, `));
    }
    press("ArrowUp");
    expect(focused()).toMatch(/^Evening News at Ten, /);
  });

  it("goes back to a programme's own time once focus has been elsewhere", () => {
    sheet();
    programme("Postgame Report").focus();
    press("ArrowDown");
    press("ArrowDown");
    expect(focused()).toMatch(/^Concert Hall, /);
    programme("Lake Country").focus();
    programme("Concert Hall").focus();
    // 9:30 PM, when Concert Hall starts, and not the 10:00 PM it came by.
    press("ArrowDown");
    expect(focused()).toMatch(/^The Long Road, /);
  });

  it("goes up and down from what is on now to what is on now", () => {
    const { from } = designGuide.today;
    const show = (title: string, start: number, end: number) => ({
      title,
      subtitle: null,
      startsAt: from + start * MINUTE,
      endsAt: from + end * MINUTE,
    });
    // On 9.1 a programme ended at 8:45 PM, inside the window and before now.
    const window = {
      ...designGuide.today,
      channels: designGuide.today.channels.map((channel) =>
        channel.number === "9.1"
          ? {
              ...channel,
              programmes: [show("Over", -15, 15), show("On", 15, 90)],
            }
          : channel,
      ),
    };
    sheet({ guide: { day: 0, window } });
    press("ArrowDown");
    expect(focused()).toMatch(/^On, /);
    press("ArrowUp");
    expect(focused()).toMatch(/^Friday Night Football, /);
  });

  it("reaches every programme of the full lineup", () => {
    sheet(fullLineup);
    const reached = new Set<Element | null>();
    const moved = (key: string) => {
      const before = document.activeElement;
      press(key);
      return document.activeElement !== before;
    };

    while (moved("ArrowUp"));
    do {
      press("Home");
      do reached.add(document.activeElement);
      while (moved("ArrowRight"));
    } while (moved("ArrowDown"));

    expect(reached.size).toBeGreaterThan(84 * 3);
    expect(reached).toEqual(new Set(programmes()));
  });

  it("keeps its keys from the page, and leaves the rest to it", () => {
    sheet();
    const onPageKey = vi.fn();
    window.addEventListener("keydown", onPageKey);
    try {
      // Left of the first programme there is nowhere to go.
      expect(press("ArrowLeft")).toBe(false);
      expect(press("ArrowDown")).toBe(false);
      expect(onPageKey).not.toHaveBeenCalled();

      expect(press("m")).toBe(true);
      expect(press("ArrowLeft", { altKey: true })).toBe(true);
      expect(onPageKey).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("keydown", onPageKey);
    }
  });

  describe("when the guide no longer has the programme it is on", () => {
    /** Today with only the first programme of each channel. */
    const shorter = {
      ...designGuide.today,
      channels: designGuide.today.channels.map((channel) => ({
        ...channel,
        programmes: channel.programmes.slice(0, 1),
      })),
    };

    it("goes on from its first stop", () => {
      const { props, rerender } = sheet();
      press("End");
      expect(stops()).toEqual([
        last(within(row("7.1 WDTV")).getAllByRole("button")),
      ]);
      rerender(<GuideSheet {...props} guide={{ day: 0, window: shorter }} />);
      expect(stops()).toEqual([programme("Friday Night Football")]);
      // The keys would otherwise be the page's, and change the channel.
      expect(programme("Friday Night Football")).toHaveFocus();
    });

    it("leaves focus alone when it had already gone elsewhere", async () => {
      const { props, rerender } = sheet();
      press("End");
      (document.activeElement as HTMLElement).blur();
      await Promise.resolve();
      rerender(<GuideSheet {...props} guide={{ day: 0, window: shorter }} />);
      expect(document.body).toHaveFocus();
    });
  });
});
