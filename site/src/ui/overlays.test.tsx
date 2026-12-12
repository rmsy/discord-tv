import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { BottomSheet } from "./BottomSheet";
import { Drawer } from "./Drawer";
import { Popover } from "./Popover";
import { Scrim } from "./Scrim";
import { TabPanel, Tabs } from "./Tabs";
import { pageKeys, stubAnimations } from "./testing";

type Render = (open: boolean, onClose: () => void) => ReactNode;

const content = (
  <>
    <button>First</button>
    <button>Last</button>
  </>
);

const overlays = {
  Drawer: (open, onClose) => (
    <Drawer open={open} label="Channels" onClose={onClose}>
      {content}
    </Drawer>
  ),
  "BottomSheet, peek": (open, onClose) => (
    <BottomSheet variant="peek" open={open} label="Guide" onClose={onClose}>
      {content}
    </BottomSheet>
  ),
  "BottomSheet, fill": (open, onClose) => (
    <BottomSheet variant="fill" open={open} label="Guide" onClose={onClose}>
      {content}
    </BottomSheet>
  ),
  "BottomSheet, modal": (open, onClose) => (
    <BottomSheet variant="modal" open={open} label="Captions" onClose={onClose}>
      {content}
    </BottomSheet>
  ),
  Popover: (open, onClose) => (
    <Popover open={open} label="Watching" onClose={onClose}>
      {content}
    </Popover>
  ),
  Scrim: (open, onClose) => (
    <Scrim open={open} label="Still watching?" onClose={onClose}>
      {content}
    </Scrim>
  ),
} satisfies Record<string, Render>;

/** A page with a control that opens the overlay and something else beside it. */
function Page({
  overlay,
  startOpen = false,
  onElsewhere,
}: {
  overlay: Render;
  startOpen?: boolean;
  onElsewhere?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        Opener
      </button>
      <button onClick={onElsewhere}>Elsewhere</button>
      {overlay(open, () => setOpen(false))}
    </>
  );
}

const opener = () => screen.getByRole("button", { name: "Opener" });
const elsewhere = () => screen.getByRole("button", { name: "Elsewhere" });

/** Listens as a page shortcut would, until the test is over. */
describe.each(Object.entries(overlays))("%s", (_name, overlay) => {
  it("is not in the page while it is closed", () => {
    render(<Page overlay={overlay} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is a named dialog that takes focus when it opens", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} />);

    await user.click(opener());
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName();
    expect(dialog).toHaveFocus();
  });

  it("closes on Esc and hands focus back to what opened it", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} />);
    await user.click(opener());

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener()).toHaveFocus();
  });

  it("with nothing to hand focus back to, has the next Tab start from the top of the page", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} startOpen />);
    expect(screen.getByRole("dialog")).toHaveFocus();
    const reached: EventTarget[] = [];
    const onFocus = (event: FocusEvent) => reached.push(event.target!);
    document.addEventListener("focusin", onFocus);
    try {
      await user.keyboard("{Escape}");
    } finally {
      document.removeEventListener("focusin", onFocus);
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Focused and let go, so the browser starts Tab from there.
    expect(reached).toContain(document.body);
    expect(document.body).toHaveFocus();
    expect(document.body).not.toHaveAttribute("tabindex");
  });

  it("keeps the Esc that closed it from the page", async () => {
    const user = userEvent.setup();
    const onPageKey = pageKeys();
    render(<Page overlay={overlay} />);

    await user.click(opener());
    await user.keyboard("{Escape}");
    expect(onPageKey).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onPageKey).toHaveBeenCalledTimes(1);
  });

  it("can be reached and used by keyboard", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} startOpen />);

    await user.tab();
    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  });
});

describe.each(["BottomSheet, modal", "Scrim"] as const)("%s", (name) => {
  const overlay = overlays[name];

  it("says it is modal and keeps Tab inside", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} startOpen />);
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });

    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    await user.tab();
    await user.tab();
    expect(last).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
  });

  it("takes focus back when it lands outside", () => {
    render(<Page overlay={overlay} startOpen />);
    act(() => elsewhere().focus());
    expect(screen.getByRole("dialog")).toHaveFocus();
  });
});

describe.each([
  "Drawer",
  "BottomSheet, peek",
  "BottomSheet, fill",
  "Popover",
] as const)("%s", (name) => {
  it("leaves the rest of the page reachable", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlays[name]} startOpen />);

    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-modal");
    act(() => elsewhere().focus());
    expect(elsewhere()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe.each(["Popover", "BottomSheet, modal"] as const)("%s", (name) => {
  const overlay = overlays[name];

  it("closes on a press outside, and leaves focus where the press put it", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} />);
    await user.click(opener());

    await user.click(elsewhere());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();
  });

  // A popover leaves the press to what is under it, so a press on another
  // menu's control swaps menus in one go. A modal sheet's dimmed page does not.
  const pressesThrough = name === "Popover";

  it(`${pressesThrough ? "presses" : "presses nothing"} under a press outside`, async () => {
    const user = userEvent.setup();
    const onElsewhere = vi.fn();
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);

    await user.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(pressesThrough ? 1 : 0);
    await user.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(pressesThrough ? 2 : 1);
  });

  it("stays open on a press inside", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} startOpen />);

    await user.click(screen.getByRole("button", { name: "First" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("lets the control that opened it close it", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlay} />);

    await user.click(opener());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(opener());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("BottomSheet, modal", () => {
  const overlay = overlays["BottomSheet, modal"];

  it("presses nothing that comes under the finger once it has left", () => {
    // A press held past the sheet's leaving fade lifts, and clicks, after
    // the sheet and its dimmed page have gone.
    const onElsewhere = vi.fn();
    const onPageClick = vi.fn();
    document.addEventListener("click", onPageClick, true);
    onTestFinished(() =>
      document.removeEventListener("click", onPageClick, true),
    );
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.pointerUp(elsewhere());
    fireEvent.click(elsewhere());

    expect(onElsewhere).not.toHaveBeenCalled();
    // What listens to the whole page on the way down still hears it.
    expect(onPageClick).toHaveBeenCalledTimes(1);
  });

  it("presses nothing under a second press on the dimmed page as it leaves", () => {
    // The second tap comes down on the dim while it fades, and is held
    // until the dim has gone.
    const animations = stubAnimations();
    animations.fadeOnLeaving(250);
    const onElsewhere = vi.fn();
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);
    const dialog = screen.getByRole("dialog");
    const dim = dialog.previousElementSibling!;

    fireEvent.pointerDown(dim);
    expect(dialog).toHaveAttribute("data-leaving");
    fireEvent.pointerUp(dim);
    fireEvent.click(dim);

    fireEvent.pointerDown(dim);
    animations.end(dialog);
    expect(dim).not.toBeInTheDocument();
    fireEvent.pointerUp(elsewhere());
    fireEvent.click(elsewhere());
    expect(onElsewhere).not.toHaveBeenCalled();

    // The press after that is the page's again.
    fireEvent.pointerDown(elsewhere());
    fireEvent.pointerUp(elsewhere());
    fireEvent.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });

  it("presses what comes next when the press outside makes no click", () => {
    const onElsewhere = vi.fn();
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);

    // A finger that scrolls instead of tapping.
    fireEvent.pointerDown(document.body);
    fireEvent.pointerCancel(document.body);
    fireEvent.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });

  it("presses what comes a while after a press that lifted with no click", () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const onElsewhere = vi.fn();
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);

    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    vi.advanceTimersByTime(1000);
    // As a screen reader presses, with no pointer before it.
    fireEvent.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });

  it("leaves the click to a press with another button", () => {
    const onElsewhere = vi.fn();
    render(<Page overlay={overlay} startOpen onElsewhere={onElsewhere} />);

    fireEvent.pointerDown(document.body, { button: 2 });
    fireEvent.click(elsewhere());
    expect(onElsewhere).toHaveBeenCalledTimes(1);
  });
});

describe.each([
  "Drawer",
  "BottomSheet, peek",
  "BottomSheet, fill",
  "Scrim",
] as const)("%s", (name) => {
  it("stays open on a press outside", async () => {
    const user = userEvent.setup();
    render(<Page overlay={overlays[name]} startOpen />);

    await user.click(document.body);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("BottomSheet", () => {
  /** What the sheet draws in its box besides itself. */
  const behind = () => {
    const sheet = screen.getByRole("dialog");
    return [...(sheet.parentElement?.children ?? [])].filter(
      (part) => part !== sheet,
    );
  };

  it("draws a shade behind a peek sheet", () => {
    render(<Page overlay={overlays["BottomSheet, peek"]} startOpen />);
    expect(behind()).toHaveLength(1);
  });

  it("draws nothing behind a sheet that fills its box", () => {
    render(<Page overlay={overlays["BottomSheet, fill"]} startOpen />);
    expect(behind()).toHaveLength(0);
  });
});

describe("Scrim", () => {
  it("stays open on Esc when it has to be answered", async () => {
    const user = userEvent.setup();
    const onPageKey = pageKeys();
    render(
      <Scrim open label="Still watching?">
        <button>Keep watching</button>
      </Scrim>,
    );

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onPageKey).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab to the controls that are tab stops", async () => {
    const user = userEvent.setup();
    const days = [
      { id: "tonight", label: "Tonight" },
      { id: "tomorrow", label: "Tue 8" },
    ];
    render(
      <Scrim open label="Guide">
        <button>Close</button>
        <Tabs
          id="days"
          label="Day"
          tabs={days}
          selected="tonight"
          onSelect={() => undefined}
        />
        <TabPanel tabsId="days" tab="tonight">
          Tonight
        </TabPanel>
      </Scrim>,
    );

    await user.tab();
    await user.tab();
    expect(screen.getByRole("tab", { name: "Tonight" })).toHaveFocus();
    // "Tue 8" is reached with the arrow keys, so Tab wraps from here.
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("tab", { name: "Tonight" })).toHaveFocus();
  });

  it("starts on the control marked for it", () => {
    render(
      <Scrim open label="Still watching?">
        <button>Stop</button>
        <button data-autofocus>Keep watching</button>
      </Scrim>,
    );
    expect(screen.getByRole("button", { name: "Keep watching" })).toHaveFocus();
  });

  it("holds focus on itself when it has nothing to focus", async () => {
    const user = userEvent.setup();
    render(
      <Scrim open label="Tuning">
        <p>This might take a few seconds.</p>
      </Scrim>,
    );
    await user.tab();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });
});

describe("Popover", () => {
  function TwoOpeners() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button aria-expanded={open} aria-controls="watching">
          Watching
        </button>
        <button aria-expanded aria-controls="drawer">
          Channels
        </button>
        <Popover
          open={open}
          label="Watching"
          id="watching"
          onClose={() => setOpen(false)}
        >
          {content}
        </Popover>
      </>
    );
  }

  it("leaves a press on its own control to that control", async () => {
    const user = userEvent.setup();
    render(<TwoOpeners />);

    await user.click(screen.getByRole("button", { name: "Watching" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes on a press on a control that opens something else", async () => {
    const user = userEvent.setup();
    render(<TwoOpeners />);

    await user.click(screen.getByRole("button", { name: "Channels" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("overlays on top of each other", () => {
  function Stack() {
    const [drawer, setDrawer] = useState(true);
    const [popover, setPopover] = useState(false);
    return (
      <>
        <Drawer open={drawer} label="Channels" onClose={() => setDrawer(false)}>
          <button onClick={() => setPopover(true)}>Open menu</button>
        </Drawer>
        <Popover
          open={popover}
          label="Watching"
          onClose={() => setPopover(false)}
        >
          <button>Join</button>
        </Popover>
      </>
    );
  }

  it("closes one for each Esc, the newest first", async () => {
    const user = userEvent.setup();
    render(<Stack />);
    await user.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Channels");
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus();

    // Holding the key down does not go on to close the next one.
    const onPageKey = pageKeys();
    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onPageKey).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("leaving", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  let animations: ReturnType<typeof stubAnimations>;
  beforeEach(() => {
    animations = stubAnimations();
  });
  const animateOverlays = () => animations.fadeOnLeaving(200);

  const popover = (open: boolean) => (
    <Popover open={open} label="Watching" onClose={() => undefined}>
      <button>Join</button>
    </Popover>
  );

  it("stays in the page, out of reach, until its animation ends", () => {
    animateOverlays();
    const { rerender } = render(popover(true));
    const join = screen.getByText("Join");
    animations.fade(join, 200);
    rerender(popover(false));

    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(dialog).toHaveAttribute("inert");
    expect(dialog).toHaveAttribute("data-leaving");

    // An animation ending inside it is not its own.
    animations.end(join);
    expect(dialog).toBeInTheDocument();
    animations.end(dialog);
    expect(dialog).not.toBeInTheDocument();
  });

  it("leaves anyway if the animation never reports its end", () => {
    animateOverlays();
    vi.useFakeTimers();
    const { rerender } = render(popover(true));
    rerender(popover(false));
    expect(screen.getByRole("dialog", { hidden: true })).toBeInTheDocument();

    act(() => {
      vi.runAllTimers();
    });
    expect(
      screen.queryByRole("dialog", { hidden: true }),
    ).not.toBeInTheDocument();
  });

  it("comes back whole when it is opened again while leaving", () => {
    animateOverlays();
    const { rerender } = render(popover(true));
    rerender(popover(false));
    rerender(popover(true));

    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveAttribute("inert");
    expect(dialog).not.toHaveAttribute("data-leaving");
  });

  // Drawn as a screen draws them: what to show turns empty as they close.
  // The drawer shows it twice, in its header and its content.
  const told: [string, number, (shows: string | null) => ReactNode][] = [
    [
      "Drawer",
      2,
      (shows) => (
        <Drawer
          open={shows !== null}
          label={shows ?? ""}
          onClose={() => undefined}
          header={shows && <h2>{shows}</h2>}
        >
          {shows && <p>{shows}</p>}
        </Drawer>
      ),
    ],
    [
      "BottomSheet",
      1,
      (shows) => (
        <BottomSheet
          variant="peek"
          open={shows !== null}
          label={shows ?? ""}
          onClose={() => undefined}
        >
          {shows && <p>{shows}</p>}
        </BottomSheet>
      ),
    ],
    [
      "Popover",
      1,
      (shows) => (
        <Popover
          open={shows !== null}
          label={shows ?? ""}
          onClose={() => undefined}
        >
          {shows && <p>{shows}</p>}
        </Popover>
      ),
    ],
    [
      "Scrim",
      1,
      (shows) => (
        <Scrim open={shows !== null} label={shows ?? ""}>
          {shows && <p>{shows}</p>}
        </Scrim>
      ),
    ],
  ];

  it.each(told)(
    "%s keeps showing what it showed while it leaves",
    (_, copies, draw) => {
      animateOverlays();
      const { rerender } = render(draw("9.1"));
      rerender(draw(null));

      const dialog = screen.getByRole("dialog", { hidden: true });
      expect(dialog).toHaveAttribute("data-leaving");
      expect(dialog).toHaveAttribute("aria-label", "9.1");
      expect(within(dialog).getAllByText("9.1")).toHaveLength(copies);

      animations.end(dialog);
      expect(dialog).not.toBeInTheDocument();
      rerender(draw("7.1"));
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "7.1".repeat(copies),
        { normalizeWhitespace: true },
      );
    },
  );

  it("leaves at once when it has no animation to play", () => {
    const { rerender } = render(popover(true));
    rerender(popover(false));
    expect(
      screen.queryByRole("dialog", { hidden: true }),
    ).not.toBeInTheDocument();
  });
});
