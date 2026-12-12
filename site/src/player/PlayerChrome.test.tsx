import { scenes, type GrantedScene } from "@discord-tv/shared/fixtures";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SceneView } from "../dev/SceneView";
import {
  GivesWay,
  NowPlaying,
  PictureControls,
  PlayerChrome,
  type PlayerChromeProps,
  PlayerShades,
  TopBar,
} from "./PlayerChrome";
import styles from "./PlayerChrome.module.css";
import css from "./PlayerChrome.module.css?raw";
import { findLogos, Icon, type IconName, Logos } from "../ui";
import type { Panel } from "./PlayerScreen";
import { IN_THE_PAGE, type PresentationState } from "./presentation";
import { IDLE_MS } from "./useIdle";

// Times are written by the browser's own formatter. Here the viewer is in
// Chicago, where the fixtures are set, and reads them the American way.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

function spies(): PlayerChromeProps["actions"] {
  return {
    play: vi.fn(),
    setMuted: vi.fn(),
    setVolume: vi.fn(),
    togglePictureInPicture: vi.fn(),
    toggleFullScreen: vi.fn(),
    setControls: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
  };
}

/** What PlayerScreen gives the chrome for a scene, on a desktop. */
function given(
  scene: GrantedScene,
  changes: Partial<PlayerChromeProps> = {},
): PlayerChromeProps {
  const on = scene.picture?.channel;
  return {
    channel: scene.channels.find(({ number }) => number === on) ?? null,
    now: scene.now,
    watching: Object.values(scene.viewers).reduce((sum, n) => sum + n, 0),
    muted: scene.muted,
    volume: scene.remembered.volume,
    canSetVolume: true,
    touch: false,
    controls: scene.controls,
    open: scene.open?.panel ?? null,
    actions: spies(),
    ...changes,
  };
}

function draw(scene: GrantedScene, changes?: Partial<PlayerChromeProps>) {
  const props = given(scene, changes);
  const { container, unmount } = render(<PlayerChrome {...props} />);
  return {
    actions: props.actions,
    chrome: container.firstElementChild,
    unmount,
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const controls = () => within(screen.getByRole("group", { name: "Controls" }));

describe("the playing scene", () => {
  it("has the wordmark, how many are watching, and the two pills", () => {
    draw(scenes.playing);
    const bar = within(screen.getByRole("banner"));
    expect(bar.getByText("Discord TV")).toBeVisible();
    expect(
      bar.getAllByRole("button").map((control) => control.textContent),
    ).toEqual(["5 watching", "Channels", "Guide"]);
  });

  it("says what is playing", () => {
    draw(scenes.playing);
    expect(screen.getByText("Live")).toBeVisible();
    expect(screen.getByText("7.1 WDTV")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 1, name: "Friday Night Football" }),
    ).toBeVisible();
    expect(
      screen.getByText("Harbor City at Lakeview, until 10:00 PM"),
    ).toBeVisible();
  });

  it("shows how far through the programme is, between its two times", () => {
    draw(scenes.playing);
    const bar = screen.getByRole("progressbar", { name: "Programme progress" });
    // 8:52 PM in a programme from 7:00 to 10:00.
    expect(bar).toHaveAttribute("aria-valuenow", "62");
    expect(bar.parentElement).toHaveTextContent(/^7:0010:00$/);
  });

  it("names each control", () => {
    draw(scenes.playing);
    expect(
      controls()
        .getAllByRole("button")
        .map((control) => control.getAttribute("aria-label")),
    ).toEqual([
      "Mute",
      "Captions",
      "Audio track",
      "Picture in picture",
      "Full screen",
    ]);
    expect(controls().getByRole("slider", { name: "Volume" })).toHaveValue(
      "70",
    );
  });

  it("draws no channel cards and no tuner count", () => {
    const { chrome } = draw(scenes.playing);
    // Every channel but the one that is on is named nowhere in the chrome.
    for (const { number, name } of scenes.playing.channels) {
      if (number !== "7.1") expect(chrome).not.toHaveTextContent(name);
    }
    expect(chrome).not.toHaveTextContent(/tuner|in use/i);
  });

  it("marks nothing as open", () => {
    draw(scenes.playing);
    for (const control of screen.getAllByRole("button", { expanded: false })) {
      expect(control).toHaveAttribute("aria-haspopup", "dialog");
    }
    expect(screen.queryByRole("button", { expanded: true })).toBeNull();
  });
});

describe("the channel's logo", () => {
  function drawWithLogos(scene: GrantedScene) {
    render(
      <Logos value={findLogos(scene.channels, ({ id }) => `/${id}.png`)}>
        <PlayerChrome {...given(scene)} />
      </Logos>,
    );
  }
  const line = () => screen.getByText("Live").parentElement;

  it("sits small between Live and the channel, saying nothing the line does not", () => {
    drawWithLogos(scenes.playing);
    const logo = line()?.querySelector("[data-logo]");
    expect(logo?.querySelector("img")).toHaveAttribute("src", "/wdtv.png");
    expect(logo?.querySelector("img")).toHaveAttribute("alt", "");
    expect(logo).toHaveAttribute("data-logo", "sm");
    expect(line()).toHaveTextContent(/^Live 7\.1 WDTV$/);
    expect(line()?.firstElementChild).toHaveTextContent("Live");
    expect(line()?.children[1]).toBe(logo);
  });

  it("is left out for a channel with none", () => {
    drawWithLogos({
      ...scenes.playing,
      picture: scenes.playing.picture && {
        ...scenes.playing.picture,
        channel: "11.1",
      },
    });
    expect(line()?.querySelector("[data-logo]")).toBeNull();
    expect(line()).toHaveTextContent(/^Live 11\.1 WPBT$/);
  });
});

describe("each control calls its action and nothing else", () => {
  const presses: [
    string | RegExp,
    keyof PlayerChromeProps["actions"],
    unknown[],
  ][] = [
    ["Mute", "setMuted", [true]],
    ["Captions", "open", ["captions-audio"]],
    ["Audio track", "open", ["captions-audio"]],
    ["Picture in picture", "togglePictureInPicture", []],
    ["Full screen", "toggleFullScreen", []],
    ["5 watching", "open", ["watching"]],
    ["Channels", "open", ["drawer"]],
    ["Guide", "open", ["guide"]],
  ];

  it.each(presses)("%s", async (name, action, args) => {
    const { actions } = draw(scenes.playing);
    await userEvent.click(button(name));

    expect(actions[action]).toHaveBeenCalledExactlyOnceWith(...args);
    for (const [other, spy] of Object.entries(actions)) {
      if (other !== action) expect(spy).not.toHaveBeenCalled();
    }
  });

  it("the volume slider", () => {
    const { actions } = draw(scenes.playing);
    const slider = screen.getByRole("slider", { name: "Volume" });
    expect(slider).toHaveAttribute("aria-valuetext", "70%");

    fireEvent.change(slider, { target: { value: "45" } });
    expect(actions.setVolume).toHaveBeenCalledExactlyOnceWith(0.45);
    expect(actions.setMuted).not.toHaveBeenCalled();
  });

  it("the volume slider sits on a step, and says where it is", () => {
    draw(scenes.playing, { volume: 0.72 });
    const slider = screen.getByRole("slider", { name: "Volume" });
    expect(slider).toHaveValue("70");
    expect(slider).toHaveAttribute("aria-valuetext", "70%");
    expect(slider.style.getPropertyValue("--volume")).toBe("0.7");
  });

  it("the volume slider keeps the keys it moves on from the page's shortcuts", () => {
    const onKeyDown = vi.fn<(event: KeyboardEvent) => void>();
    document.body.addEventListener("keydown", onKeyDown);
    draw(scenes.playing);
    const slider = screen.getByRole("slider", { name: "Volume" });

    for (const key of ["ArrowLeft", "ArrowUp", "PageDown", "Home", "End"]) {
      fireEvent.keyDown(slider, { key });
    }
    expect(onKeyDown).not.toHaveBeenCalled();

    for (const key of ["m", "g", "Escape", "Tab"]) {
      fireEvent.keyDown(slider, { key });
    }
    expect(onKeyDown).toHaveBeenCalledTimes(4);
    document.body.removeEventListener("keydown", onKeyDown);
  });

  const openers = presses.flatMap(([name, action, [panel]]) =>
    action === "open" ? [[name, panel as Panel] as const] : [],
  );

  it.each(openers)("%s closes what it opened", async (name, open) => {
    const { actions } = draw(scenes.playing, { open });
    expect(button(name)).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(button(name));
    expect(actions.close).toHaveBeenCalledOnce();
    expect(actions.open).not.toHaveBeenCalled();
  });
});

describe("full screen and picture in picture", () => {
  const present = (change: Partial<PresentationState> = {}) =>
    draw(scenes.playing, { presentation: { ...IN_THE_PAGE, ...change } });
  const names = () =>
    controls()
      .getAllByRole("button")
      .map((control) => control.getAttribute("aria-label"));
  /** The drawing inside a control, to compare with an icon's own. */
  const drawing = (control: HTMLElement) =>
    control.querySelector("svg")?.innerHTML;
  // Drawn apart from the page, so the screen holds only the chrome.
  const icon = (name: IconName) =>
    render(<Icon name={name} />, {
      container: document.createElement("div"),
    }).container.querySelector("svg")?.innerHTML;

  it("offers both, unpressed, while the picture is in the page", () => {
    present();
    expect(names().slice(-2)).toEqual(["Picture in picture", "Full screen"]);
    expect(button("Picture in picture")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(drawing(button("Full screen"))).toBe(icon("fullScreen"));
  });

  it("draws the artboards' controls when nobody says", () => {
    draw(scenes.playing, { presentation: undefined });
    expect(names().slice(-2)).toEqual(["Picture in picture", "Full screen"]);
  });

  it("does not say whether picture in picture is on when nobody says", () => {
    draw(scenes.playing, { presentation: undefined });
    expect(button("Picture in picture")).not.toHaveAttribute("aria-pressed");
  });

  it("offers to leave full screen while in it", async () => {
    const { actions } = present({ fullScreen: true });
    const leave = button("Exit full screen");
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull();
    expect(drawing(leave)).toBe(icon("exitFullScreen"));
    // A press is the same request either way: the engine knows which.
    await userEvent.click(leave);
    expect(actions.toggleFullScreen).toHaveBeenCalledOnce();
  });

  it("marks picture in picture as pressed while the picture is in its window", async () => {
    const { actions } = present({ pictureInPicture: true });
    const control = button("Picture in picture");
    expect(control).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(control);
    expect(actions.togglePictureInPicture).toHaveBeenCalledOnce();
  });

  it("does both at once", () => {
    present({ fullScreen: true, pictureInPicture: true });
    expect(names().slice(-2)).toEqual([
      "Picture in picture",
      "Exit full screen",
    ]);
    expect(button("Picture in picture")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it.each([
    [{ canPictureInPicture: false }, ["Full screen"]],
    [{ canFullScreen: false }, ["Picture in picture"]],
    [{ canFullScreen: false, canPictureInPicture: false }, []],
  ])("leaves out what the browser cannot do: %o", (change, left) => {
    present(change);
    expect(names()).toEqual(["Mute", "Captions", "Audio track", ...left]);
  });
});

describe("the muted scene", () => {
  it("has the solid pill in place of the mute button and the slider", async () => {
    const { actions } = draw(scenes.muted);
    expect(screen.queryByRole("button", { name: "Mute" })).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    // The pill takes their place: it is the first of the controls.
    expect(controls().getAllByRole("button")[0]).toBe(
      button("Click to unmute"),
    );

    await userEvent.click(button("Click to unmute"));
    expect(actions.setMuted).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("reads Tap to unmute on a touch screen", () => {
    draw(scenes.muted, { touch: true });
    expect(button("Tap to unmute")).toBeVisible();
    expect(screen.queryByText("Click to unmute")).toBeNull();
  });

  it("keeps the keyboard's focus when the pill and the mute button swap", () => {
    const props = given(scenes.muted);
    const { rerender } = render(<PlayerChrome {...props} />);

    // However the sound changed: a press, or the M key.
    button("Click to unmute").focus();
    rerender(<PlayerChrome {...props} muted={false} />);
    expect(button("Mute")).toHaveFocus();

    rerender(<PlayerChrome {...props} muted />);
    expect(button("Click to unmute")).toHaveFocus();
  });

  it("leaves focus alone when it was somewhere else", () => {
    const props = given(scenes.muted);
    const { rerender } = render(<PlayerChrome {...props} />);
    button("Guide").focus();
    rerender(<PlayerChrome {...props} muted={false} />);
    expect(button("Guide")).toHaveFocus();
  });

  it("does not take focus back when the controls return from under the guide", () => {
    const props = given(scenes.playing);
    const { rerender } = render(<PlayerChrome {...props} />);
    button("Mute").focus();
    rerender(<PlayerChrome {...props} open="guide" />);
    button("Guide").focus();
    rerender(<PlayerChrome {...props} />);
    expect(button("Guide")).toHaveFocus();
  });
});

describe("where the page cannot set the volume", () => {
  // An iPad before iPadOS 26: the volume is the viewer's buttons alone.
  it("draws Mute without the slider", async () => {
    const { actions } = draw(scenes.playing, { canSetVolume: false });
    expect(screen.queryByRole("slider")).toBeNull();
    // Mute goes straight on to Captions.
    expect(
      controls()
        .getAllByRole("button")
        .slice(0, 2)
        .map((control) => control.getAttribute("aria-label")),
    ).toEqual(["Mute", "Captions"]);

    await userEvent.click(button("Mute"));
    expect(actions.setMuted).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("still offers the pill while muted", () => {
    draw(scenes.muted, { canSetVolume: false, touch: true });
    expect(button("Tap to unmute")).toBeVisible();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("keeps the keyboard's focus when the pill and the mute button swap", () => {
    const props = given(scenes.muted, { canSetVolume: false });
    const { rerender } = render(<PlayerChrome {...props} />);
    button("Click to unmute").focus();
    rerender(<PlayerChrome {...props} muted={false} />);
    expect(button("Mute")).toHaveFocus();
  });
});

describe("the idle scene", () => {
  it("is marked as hidden, which is what the stylesheet fades", () => {
    const { chrome } = draw(scenes.idleCaptions);
    expect(chrome).toHaveAttribute("data-controls", "hidden");
  });

  it("can still take the keyboard's focus", async () => {
    draw(scenes.idleCaptions);
    await userEvent.tab();
    expect(button("5 watching")).toHaveFocus();
  });

  it("is shown in the playing scene", () => {
    const { chrome } = draw(scenes.playing);
    expect(chrome).toHaveAttribute("data-controls", "shown");
  });
});

describe("a stopped picture", () => {
  it("says Paused where it said Live", () => {
    draw(scenes.playing, { paused: true });
    expect(screen.getByText("Paused")).toBeVisible();
    expect(screen.queryByText("Live")).toBeNull();
  });
});

// How the wait behaves is in useIdle.test.tsx. These check the chrome uses it.
describe("when the viewer is still", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks to hide, and to come back when the pointer moves", () => {
    const props = given(scenes.playing);
    const { rerender } = render(<PlayerChrome {...props} />);
    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(props.actions.setControls).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(props.actions.setControls).toHaveBeenLastCalledWith("hidden");

    rerender(<PlayerChrome {...props} controls="hidden" />);
    fireEvent.pointerMove(document, { screenX: 40, pointerType: "mouse" });
    expect(props.actions.setControls).toHaveBeenLastCalledWith("shown");
  });

  it.each(["drawer", "guide", "captions-audio", "watching"] as const)(
    "stays while the %s is open",
    (open) => {
      const { actions } = draw(scenes.playing, { open });
      vi.advanceTimersByTime(IDLE_MS * 2);
      expect(actions.setControls).not.toHaveBeenCalled();
    },
  );

  it("stays for as long as the picture is stopped", () => {
    const { actions } = draw(scenes.playing, { paused: true });
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(actions.setControls).not.toHaveBeenCalled();
  });

  it("stays while the mouse rests on one of its controls", () => {
    const { actions } = draw(scenes.playing);
    fireEvent.pointerMove(button("Full screen"), {
      screenX: 80,
      pointerType: "mouse",
    });
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(actions.setControls).not.toHaveBeenCalled();
  });
});

describe("a channel with no guide data", () => {
  const scene: GrantedScene = {
    ...scenes.fullLineupDrawer,
    open: null,
    picture: { ...scenes.playing.picture!, channel: "55.12" },
  };

  it("shows the channel alone, with every control", () => {
    draw(scene);
    expect(screen.getByText("Live")).toBeVisible();
    expect(screen.getByText("55.12 EMLW")).toBeVisible();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/until/i)).toBeNull();
    expect(controls().getAllByRole("button")).toHaveLength(5);
  });

  // The controls sit lower, and the captions and audio menu follows the mark.
  it("marks itself as having no programme", () => {
    const { chrome } = draw(scene);
    expect(chrome).toHaveAttribute("data-no-programme");
  });

  // A menu closing as a panel opens must not move as it goes.
  it("keeps the mark, and only it, whatever is open", () => {
    for (const open of ["drawer", "guide"] satisfies Panel[]) {
      const on55 = draw(scene, { open });
      expect(on55.chrome).toHaveAttribute("data-no-programme");
      on55.unmount();
      const on7 = draw(scenes.playing, { open });
      expect(on7.chrome).not.toHaveAttribute("data-no-programme");
      on7.unmount();
    }
  });

  it("is not marked on a channel with a programme", () => {
    const { chrome } = draw(scenes.playing);
    expect(chrome).not.toHaveAttribute("data-no-programme");
  });
});

describe("a programme with no episode", () => {
  it("says only when it ends", () => {
    draw(scenes.fullLineupDrawer, { open: null });
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
    expect(screen.getByText(/^Until \d+:\d\d [AP]M$/)).toBeVisible();
  });
});

describe("before there is a picture", () => {
  it("shows only the top bar", () => {
    draw(scenes.tuneFailedNothingToStayOn);
    expect(screen.getByText("Discord TV")).toBeVisible();
    expect(
      screen.getAllByRole("button").map((control) => control.textContent),
    ).toEqual(["Channels", "Guide"]);
    expect(screen.queryByRole("group", { name: "Controls" })).toBeNull();
    expect(screen.queryByText("Live")).toBeNull();
  });

  it("leaves out the count while nobody is watching", () => {
    draw(scenes.firstVisit);
    expect(screen.queryByText(/watching/)).toBeNull();
  });
});

describe("beside the drawer", () => {
  it("keeps what is playing and the controls, without the progress bar", () => {
    const { chrome } = draw(scenes.drawerAll);
    expect(chrome).toHaveAttribute("data-beside-drawer");
    expect(
      screen.getByRole("heading", { name: "Friday Night Football" }),
    ).toBeVisible();
    expect(controls().getAllByRole("button")).toHaveLength(5);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(button("Channels")).toHaveAttribute("aria-expanded", "true");
  });

  it("is not arranged for the drawer otherwise", () => {
    const { chrome } = draw(scenes.playing);
    expect(chrome).not.toHaveAttribute("data-beside-drawer");
  });
});

describe("under the guide", () => {
  const block = () =>
    screen
      .getByRole("group", { name: "Controls" })
      .closest(`.${styles.bottom ?? "missing"}`);

  it("keeps only the top bar within reach", () => {
    draw(scenes.guideToday);
    expect(block()).toHaveAttribute("data-under-panel");
    expect(
      screen
        .getAllByRole("button")
        .filter((control) => !control.closest("[inert]"))
        .map((control) => control.textContent),
    ).toEqual(["5 watching", "Channels", "Guide"]);
    expect(button("Guide")).toHaveAttribute("aria-expanded", "true");
    expect(block()).toHaveAttribute("inert");
  });

  // The sheet takes a moment to arrive and to leave. The bottom block stays
  // drawn beneath it, the same element, so that the stylesheet fades it as
  // the sheet comes and goes instead of it going and coming back at once.
  it("keeps the same bottom block while the guide opens and closes", () => {
    const props = given(scenes.playing);
    const { rerender } = render(<PlayerChrome {...props} />);
    const bottom = block();
    expect(bottom).not.toBeNull();

    rerender(<PlayerChrome {...props} open="guide" />);
    expect(block()).toBe(bottom);
    expect(bottom).toHaveAttribute("inert");
    expect(bottom).toContainElement(screen.getByRole("heading"));
    expect(bottom).toContainElement(screen.getByRole("progressbar"));

    rerender(<PlayerChrome {...props} />);
    expect(block()).toBe(bottom);
    expect(bottom).not.toHaveAttribute("inert");
  });

  // Opened from the drawer, it fades out still arranged beside the drawer.
  it("keeps the arrangement it had when the guide takes the drawer's place", () => {
    const props = given(scenes.drawerAll);
    const { container, rerender } = render(<PlayerChrome {...props} />);
    const chrome = container.firstElementChild;
    expect(chrome).toHaveAttribute("data-beside-drawer");

    rerender(<PlayerChrome {...props} open="guide" />);
    expect(block()).toHaveAttribute("data-under-panel");
    expect(chrome).toHaveAttribute("data-beside-drawer");
    expect(screen.queryByRole("progressbar")).toBeNull();

    rerender(<PlayerChrome {...props} open={null} />);
    expect(chrome).not.toHaveAttribute("data-beside-drawer");
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("keeps the full arrangement when the guide opens over the picture", () => {
    const props = given(scenes.playing);
    const { container, rerender } = render(<PlayerChrome {...props} />);
    rerender(<PlayerChrome {...props} open="guide" />);
    expect(container.firstElementChild).not.toHaveAttribute(
      "data-beside-drawer",
    );
    rerender(<PlayerChrome {...props} open="drawer" />);
    expect(container.firstElementChild).toHaveAttribute("data-beside-drawer");
  });

  it.each([null, "drawer", "captions-audio", "watching", "shortcuts"] as const)(
    "is not marked with %s open",
    (open) => {
      draw(scenes.playing, { open });
      expect(block()).not.toHaveAttribute("data-under-panel");
      expect(block()).not.toHaveAttribute("inert");
    },
  );

  it("is what the stylesheet fades, with the sheet", () => {
    draw(scenes.playing);
    expect(block()).toHaveClass(styles.givesWay!);
    expect(css).toMatch(
      /\.givesWay\s*\{\s*transition: opacity var\(--duration-overlay\)/,
    );
    expect(css).toMatch(/\.givesWay\[data-under-panel\]\s*\{\s*opacity: 0;/);
  });
});

// Both the desktop chrome and the phone's sideways one give way through it.
describe("what gives way to a panel", () => {
  function part(open: Panel | null, drawerOpensBeside?: boolean) {
    const { container } = render(
      <GivesWay
        open={open}
        drawerOpensBeside={drawerOpensBeside}
        className="part"
      >
        <button type="button">Mute</button>
      </GivesWay>,
    );
    return container.firstElementChild;
  }

  it.each([
    [null, false, false],
    [null, true, false],
    ["guide", false, true],
    ["guide", true, true],
    ["drawer", false, true],
    ["drawer", true, false],
    ["captions-audio", false, false],
    ["watching", false, false],
    ["shortcuts", false, false],
  ] as const)(
    "with %s open, the drawer beside it %s, is under a panel: %s",
    (open, drawerOpensBeside, under) => {
      const drawn = part(open, drawerOpensBeside);
      expect(drawn).toHaveClass("part", styles.givesWay!);
      expect(drawn?.hasAttribute("data-under-panel")).toBe(under);
      expect(drawn?.hasAttribute("inert")).toBe(under);
    },
  );

  it("is under the drawer unless told it opens beside it", () => {
    expect(part("drawer")).toHaveAttribute("data-under-panel");
  });

  // The screen lifts the captions above it only while it is in sight.
  it("is given to `place` only while no panel takes its place", () => {
    const place = vi.fn<(part: HTMLDivElement | null) => void>();
    const given = () => place.mock.lastCall?.[0];
    const { container, rerender } = render(
      <GivesWay open={null} place={place} className="part" />,
    );
    expect(given()).toBe(container.firstElementChild);

    rerender(<GivesWay open="guide" place={place} className="part" />);
    expect(given()).toBeNull();

    rerender(<GivesWay open="captions-audio" place={place} className="part" />);
    expect(given()).toBe(container.firstElementChild);
  });
});

// PlayerScreen draws these beneath the drawer and the guide sheet, and the
// chrome above them: PlayerScreen.test.tsx holds it to that order.
describe("the shades", () => {
  const top = `.${styles.shadeTop ?? "missing"}`;
  const bottom = `.${styles.shadeBottom ?? "missing"}`;

  function shades(scene: GrantedScene) {
    const { channel, controls, open } = given(scene);
    const { container } = render(
      <PlayerShades channel={channel} controls={controls} open={open} />,
    );
    return container.firstElementChild;
  }

  it("lie behind the top bar and the bottom block", () => {
    const drawn = shades(scenes.playing);
    expect(drawn?.querySelector(top)).not.toBeNull();
    expect(drawn?.querySelector(bottom)).not.toBeNull();
  });

  it("leave the bottom out where the chrome has no bottom block", () => {
    const drawn = shades(scenes.firstVisit);
    expect(drawn?.querySelector(top)).not.toBeNull();
    expect(drawn?.querySelector(bottom)).toBeNull();
  });

  // It fades with the guide sheet, as the bottom block does.
  it("keep the bottom one under the guide, marked", () => {
    const shade = shades(scenes.guideToday)?.querySelector(bottom);
    expect(shade).toHaveAttribute("data-under-panel");
    expect(shade).toHaveClass(styles.givesWay!);
    expect(shades(scenes.playing)?.querySelector(bottom)).not.toHaveAttribute(
      "data-under-panel",
    );
  });

  it("stay as they are beside the drawer", () => {
    expect(shades(scenes.drawerAll)?.outerHTML).toBe(
      shades(scenes.playing)?.outerHTML,
    );
  });

  it("are marked as hidden with the chrome, which is what the stylesheet fades", () => {
    expect(shades(scenes.playing)).toHaveAttribute("data-controls", "shown");
    expect(shades(scenes.idleCaptions)).toHaveAttribute(
      "data-controls",
      "hidden",
    );
  });

  it("are no part of the chrome, which lies over the drawer and the guide", () => {
    const { chrome } = draw(scenes.drawerAll);
    expect(chrome?.querySelector(`${top}, ${bottom}`)).toBeNull();
  });
});

describe("while the captions and audio menu is open", () => {
  it("marks both controls as open and underlines Captions alone", () => {
    draw(scenes.captionsAudio);
    expect(button("Captions")).toHaveAttribute("aria-expanded", "true");
    expect(button("Audio track")).toHaveAttribute("aria-expanded", "true");
    expect(button("Captions")).toHaveAttribute("data-marked");
    expect(button("Audio track")).not.toHaveAttribute("data-marked");
  });

  it("marks nothing else", () => {
    draw(scenes.captionsAudio);
    expect(screen.getAllByRole("button", { expanded: true })).toHaveLength(2);
  });
});

describe("while who is watching is open", () => {
  it("marks the count", () => {
    draw(scenes.watching);
    expect(screen.getAllByRole("button", { expanded: true })).toEqual([
      button("5 watching"),
    ]);
  });
});

// The whole screen, as the gallery draws it, so that the id is looked up
// among the panels that are really there.
describe("each control names the panel it opens", () => {
  it.each([
    ["drawerAll", ["Channels"], "Channels"],
    ["guideToday", ["Guide"], "Guide"],
    ["captionsAudio", ["Captions", "Audio track"], "Captions and audio"],
    ["watching", ["5 watching"], "Who is watching"],
  ] as const)("in the scene %s", (scene, openers, panel) => {
    render(<SceneView scene={scenes[scene]} layout="desktop" touch={false} />);
    const open = screen.getByRole("dialog", { name: panel });
    for (const name of openers) {
      const id = button(name).getAttribute("aria-controls") ?? "missing";
      expect(document.getElementById(id)).toBe(open);
    }
    // A closed panel is not in the page, so its control names nothing.
    for (const closed of screen.getAllByRole("button", { expanded: false })) {
      expect(closed).not.toHaveAttribute("aria-controls");
    }
  });
});

// What the phone draws of the chrome, in its own arrangement.
describe("the parts on their own", () => {
  const channel = given(scenes.playing).channel!;

  it("writes the count as plain text in a top bar without the menu (D15)", () => {
    const actions = spies();
    render(
      <TopBar
        watching={5}
        watchingMenu={false}
        open={null}
        actions={actions}
      />,
    );
    const bar = within(screen.getByRole("banner"));
    expect(bar.getByText("5 watching")).toBeVisible();
    expect(
      bar.getAllByRole("button").map((control) => control.textContent),
    ).toEqual(["Channels", "Guide"]);
    fireEvent.click(button("Guide"));
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("guide");
  });

  it("writes the title at the size asked for", () => {
    const { rerender } = render(<NowPlaying channel={channel} />);
    const title = () => screen.getByRole("heading", { level: 1 });
    expect(title()).not.toHaveClass(styles.titleMd!);
    rerender(<NowPlaying channel={channel} titleSize="md" />);
    expect(title()).toHaveClass(styles.title!, styles.titleMd!);
    expect(css).toMatch(
      /\.titleMd \{\s*font-size: var\(--text-title-md\);\s*\}/,
    );
  });

  it("puts what it is given at the end of the first line", () => {
    render(<NowPlaying channel={channel} end={<span>5 watching</span>} />);
    const name = screen.getByText("7.1 WDTV");
    // Beside the line, not in it, so the line still reads as before.
    const line = name.closest("p");
    expect(line).toHaveTextContent(/^Live\s*7\.1 WDTV$/);
    expect(line?.nextElementSibling).toBe(screen.getByText("5 watching"));
    // The line stays on one line, and the name takes only the room left,
    // cut short with an ellipsis where there is none.
    expect(name).toHaveClass(styles.name!);
    expect(css).toMatch(/\.channel \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(
      /\.firstLine > \.channel \{\s*flex: 1;\s*min-width: 0;\s*\}/,
    );
    const rule = /\.name \{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const declaration of [
      "flex: 1;",
      "min-width: 0;",
      "overflow: hidden;",
      "text-overflow: ellipsis;",
    ]) {
      expect(rule).toContain(declaration);
    }
  });

  it("underlines neither track control where asked not to", () => {
    render(
      <PictureControls open="captions-audio" mark={false} actions={spies()} />,
    );
    for (const name of ["Captions", "Audio track"]) {
      expect(button(name)).toHaveAttribute("aria-expanded", "true");
      expect(button(name)).not.toHaveAttribute("data-marked");
    }
  });

  it("marks each control with what it is, for a layout that changes", () => {
    draw(scenes.playing);
    const places = [...document.querySelectorAll("[data-place]")].map(
      (control) => [
        control.getAttribute("aria-label") ?? control.textContent,
        control.getAttribute("data-place"),
      ],
    );
    expect(places).toEqual([
      ["Channels", "channels"],
      ["Guide", "guide"],
      ["Mute", "sound"],
      ["Captions", "captions"],
      ["Audio track", "audio"],
      ["Picture in picture", "pictureInPicture"],
      ["Full screen", "fullScreen"],
    ]);
  });
});

describe("the bottom block, for the captions to clear", () => {
  const placed = (scene: GrantedScene, open?: Panel) => {
    const placeBottom = vi.fn<(block: HTMLDivElement | null) => void>();
    draw(scene, { placeBottom, ...(open && { open }) });
    return placeBottom.mock.lastCall?.[0] ?? null;
  };

  it("is given while the controls show", () => {
    expect(placed(scenes.playing)).toHaveClass(styles.bottom!);
  });

  it("is given beside the drawer, where it is still in sight", () => {
    expect(placed(scenes.playing, "drawer")).toHaveClass(styles.bottom!);
  });

  it("is not given while the controls are away", () => {
    expect(placed(scenes.idleCaptions)).toBeNull();
  });

  it("is not given under the guide", () => {
    expect(placed(scenes.playing, "guide")).toBeNull();
  });
});
