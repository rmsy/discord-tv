import type { ChannelNumber } from "@discord-tv/shared";
import {
  designChannels,
  NOW,
  scenes,
  streamTracks,
  tuneFailures,
} from "@discord-tv/shared/fixtures";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import {
  PlayerScreen,
  type PlayerActions,
  type ScreenState,
} from "../player/PlayerScreen";
import { shortcutList } from "../prompts/shortcutList";
import type { Player } from "./usePlayer";
import {
  NUMBER_ENTRY_MS,
  SHORTCUTS,
  channelFor,
  useShortcuts,
} from "./useShortcuts";

type Granted = Extract<ScreenState, { access: "granted" }>;

const [station] = designChannels.channels;
if (!station) throw new Error("the design lineup has no channels");

/** Channels in the order they are listed, numbered as a test needs. */
const lineup = (...numbers: ChannelNumber[]) =>
  numbers.map((number) => ({ ...station, number }));

const LINEUP = lineup("2.1", "5.1", "7.1", "9.1", "11.1", "23.4", "55.12");

const TRACKS = streamTracks.several;

/** 7.1 playing with sound, nothing open, no favorites. */
function granted(changes: Partial<Granted> = {}): Granted {
  return {
    ...scenes.playing,
    channels: LINEUP,
    remembered: { volume: 0.5, favorites: [] },
    picture: {
      channel: "7.1",
      tracks: TRACKS,
      captionTrack: null,
      audioTrack: "audio-1",
    },
    stillWatching: null,
    ...changes,
  };
}

function fakeActions(): PlayerActions {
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

/** The hook, given `state`. `show` gives it another state later. */
function draw(
  state: ScreenState | null = granted(),
  options?: Parameters<typeof useShortcuts>[1],
) {
  const actions = fakeActions();
  const player = (state: ScreenState | null): Player => ({
    state,
    actions,
    engine: null,
    video: null,
    logos: () => null,
  });
  const hook = renderHook((given: Player) => useShortcuts(given, options), {
    initialProps: player(state),
  });
  return {
    actions,
    show: (next: ScreenState | null) => hook.rerender(player(next)),
    /** The digits the overlay shows. */
    entry: () => {
      const drawn = hook.result.current.state;
      return drawn?.access === "granted" ? drawn.numberEntry : undefined;
    },
  };
}

/**
 * Presses a key where the page has focus, or on `target`. Says whether the
 * hook took it, which keeps the browser from acting on it too.
 */
function press(
  key: string,
  init: KeyboardEventInit = {},
  target: Element = document.body,
): boolean {
  return !fireEvent.keyDown(target, { key, ...init });
}

/** Presses each key in turn, as a viewer typing a number. */
const type = (...keys: string[]) => keys.forEach((key) => press(key));

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** The names of the actions the hook has called. */
const called = (actions: PlayerActions) =>
  Object.entries(actions)
    .filter(([, action]) => (action as Mock).mock.calls.length > 0)
    .map(([name]) => name);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("each key on the shortcut sheet", () => {
  it("M mutes and unmutes", () => {
    const { actions, show } = draw(granted({ muted: false }));
    expect(press("m")).toBe(true);
    expect(actions.setMuted).toHaveBeenLastCalledWith(true);

    show(granted({ muted: true }));
    press("M");
    expect(actions.setMuted).toHaveBeenLastCalledWith(false);
  });

  it("Up and Down move the volume one step of the slider", () => {
    const { actions, show } = draw(
      granted({ remembered: { volume: 0.5, favorites: [] } }),
    );
    expect(press("ArrowUp")).toBe(true);
    expect(actions.setVolume).toHaveBeenLastCalledWith(0.55);
    press("ArrowDown");
    expect(actions.setVolume).toHaveBeenLastCalledWith(0.45);

    // Off a step, it lands on the nearest one.
    show(granted({ remembered: { volume: 0.52, favorites: [] } }));
    press("ArrowUp");
    expect(actions.setVolume).toHaveBeenLastCalledWith(0.55);
  });

  it("Up and Down keep moving the volume while held", () => {
    const { actions } = draw();
    press("ArrowUp", { repeat: true });
    expect(actions.setVolume).toHaveBeenCalledOnce();
  });

  it.each([
    ["playing", null],
    ["tuning", "9.1"],
  ] as const)(
    "Up and Down are left alone where the page cannot set the volume, %s",
    (_, tuning) => {
      const { actions } = draw(granted({ tuning }), { canSetVolume: false });
      expect(press("ArrowUp")).toBe(false);
      expect(press("ArrowDown", { repeat: true })).toBe(false);
      expect(actions.setVolume).not.toHaveBeenCalled();
      // Mute still works there.
      expect(press("m")).toBe(true);
      expect(actions.setMuted).toHaveBeenCalledOnce();
    },
  );

  it("Right and Left step to the next and previous channel", () => {
    const { actions } = draw();
    expect(press("ArrowRight")).toBe(true);
    expect(actions.tune).toHaveBeenLastCalledWith("9.1");
    press("ArrowLeft");
    expect(actions.tune).toHaveBeenLastCalledWith("5.1");
  });

  it("G opens the guide, and closes it", () => {
    const { actions, show } = draw();
    expect(press("g")).toBe(true);
    expect(actions.open).toHaveBeenCalledWith("guide");

    show(
      granted({
        open: {
          panel: "guide",
          day: 0,
          window: { from: NOW, to: NOW, guideEndsAt: null, channels: [] },
        },
      }),
    );
    press("G");
    expect(actions.close).toHaveBeenCalledOnce();
    expect(actions.open).toHaveBeenCalledOnce();
  });

  it("S adds the channel on screen to the favorites, or takes it out", () => {
    const { actions } = draw();
    expect(press("s")).toBe(true);
    expect(actions.toggleFavorite).toHaveBeenCalledWith("7.1");
  });

  it("C turns captions on, off, and on again with the same track", () => {
    const picture = granted().picture!;
    const { actions, show } = draw();
    expect(press("c")).toBe(true);
    expect(actions.setCaptionTrack).toHaveBeenLastCalledWith("cc1");

    show(granted({ picture: { ...picture, captionTrack: "cc3" } }));
    press("c");
    expect(actions.setCaptionTrack).toHaveBeenLastCalledWith(null);

    show(granted({ picture: { ...picture, captionTrack: null } }));
    press("c");
    expect(actions.setCaptionTrack).toHaveBeenLastCalledWith("cc3");
  });

  it("C turns on the first track when the last one is not listed", () => {
    const picture = granted().picture!;
    const { actions, show } = draw(
      granted({ picture: { ...picture, captionTrack: "cc3" } }),
    );
    show(
      granted({
        picture: {
          ...picture,
          captionTrack: null,
          tracks: { ...TRACKS, captions: TRACKS.captions.slice(0, 1) },
        },
      }),
    );
    press("c");
    expect(actions.setCaptionTrack).toHaveBeenLastCalledWith("cc1");
  });

  it("C does nothing on a channel without captions", () => {
    const picture = granted().picture!;
    const { actions } = draw(
      granted({ picture: { ...picture, tracks: streamTracks.noCaptions } }),
    );
    expect(press("c")).toBe(false);
    expect(actions.setCaptionTrack).not.toHaveBeenCalled();
  });

  it("A opens the captions and audio menu, and closes it", () => {
    const { actions, show } = draw();
    expect(press("a")).toBe(true);
    expect(actions.open).toHaveBeenCalledWith("captions-audio");

    show(granted({ open: { panel: "captions-audio" } }));
    press("a");
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("P turns picture in picture on or off", () => {
    const { actions } = draw();
    expect(press("p")).toBe(true);
    expect(actions.togglePictureInPicture).toHaveBeenCalledOnce();
  });

  it("F turns full screen on or off", () => {
    const { actions } = draw();
    expect(press("f")).toBe(true);
    expect(actions.toggleFullScreen).toHaveBeenCalledOnce();
  });

  it("? opens this list, and closes it", () => {
    const { actions, show } = draw();
    expect(press("?", { shiftKey: true })).toBe(true);
    expect(actions.open).toHaveBeenCalledWith("shortcuts");

    show(granted({ open: { panel: "shortcuts" } }));
    press("?", { shiftKey: true });
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("Esc with no digits typed is left to the overlays and the browser", () => {
    const { actions } = draw();
    expect(press("Escape")).toBe(false);
    expect(called(actions)).toEqual([]);
  });

  it("leaves every other key alone", () => {
    const { actions } = draw();
    for (const key of ["x", "Enter", " ", "Tab", "Home", "k"]) {
      expect(press(key)).toBe(false);
    }
    expect(called(actions)).toEqual([]);
  });

  it("does nothing about a channel with none on screen", () => {
    const { actions } = draw(granted({ picture: null }));
    for (const key of ["s", "c", "a", "p"]) expect(press(key)).toBe(false);
    expect(called(actions)).toEqual([]);
  });
});

describe("Left and Right (D14)", () => {
  const from = (
    channel: ChannelNumber | null,
    favorites: ChannelNumber[] = [],
  ) => {
    const { picture } = granted();
    return granted({
      picture: channel === null ? null : { ...picture!, channel },
      remembered: { volume: 0.5, favorites },
    });
  };

  it("wraps at the ends of the list", () => {
    const { actions, show } = draw(from("55.12"));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("2.1");

    show(from("2.1"));
    press("ArrowLeft");
    expect(actions.tune).toHaveBeenLastCalledWith("55.12");
  });

  it("steps through the favorites only, in the order channels are listed", () => {
    const favorites = ["23.4", "5.1"];
    const { actions, show } = draw(from("5.1", favorites));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("23.4");
    press("ArrowLeft");
    expect(actions.tune).toHaveBeenLastCalledWith("23.4");

    show(from("23.4", favorites));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("5.1");
  });

  it("goes to the nearest favorite from a channel that is not one", () => {
    const { actions } = draw(from("7.1", ["2.1", "11.1", "23.4"]));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("11.1");
    press("ArrowLeft");
    expect(actions.tune).toHaveBeenLastCalledWith("2.1");
  });

  it("does nothing with one favorite that is already on", () => {
    const { actions } = draw(from("7.1", ["7.1"]));
    expect(press("ArrowRight")).toBe(false);
    expect(press("ArrowLeft")).toBe(false);
    expect(actions.tune).not.toHaveBeenCalled();
  });

  it("steps through every channel when no favorite is in the list", () => {
    const { actions } = draw(from("7.1", ["99.1"]));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("9.1");
  });

  it("starts at an end with nothing on", () => {
    const { actions } = draw(from(null));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("2.1");
    press("ArrowLeft");
    expect(actions.tune).toHaveBeenLastCalledWith("55.12");
  });

  it("steps on from the channel being tuned", () => {
    const { actions } = draw(granted({ tuning: "9.1" }));
    press("ArrowRight");
    expect(actions.tune).toHaveBeenLastCalledWith("11.1");
  });

  it("does not repeat while held", () => {
    const { actions } = draw();
    press("ArrowRight", { repeat: true });
    expect(actions.tune).not.toHaveBeenCalled();
  });
});

describe("typing a channel number (D14)", () => {
  it.each([
    [["7", "1"], "7.1"],
    [["1", "1", "1"], "11.1"],
    [["2", "3", "4"], "23.4"],
    [["5", "5", "1", "2"], "55.12"],
    [["7", ".", "1"], "7.1"],
    // The first channel whose number starts with the digits.
    [["5"], "5.1"],
    [["5", "5"], "55.12"],
    [["2", "3"], "23.4"],
    [["7", "."], "7.1"],
  ])("%j tunes %s", (keys, channel) => {
    const { actions } = draw();
    type(...keys);
    wait(NUMBER_ENTRY_MS);
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith(channel);
  });

  it("shows the digits as they are typed, and tunes 1.5 s after the last", () => {
    const { actions, entry } = draw();
    expect(entry()).toBeNull();
    type("2");
    expect(entry()).toBe("2");
    wait(1_000);
    type("3");
    wait(1_000);
    type("4");
    expect(entry()).toBe("234");
    wait(NUMBER_ENTRY_MS - 1);
    expect(actions.tune).not.toHaveBeenCalled();

    wait(1);
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("23.4");
    expect(entry()).toBeNull();
  });

  it("shows a period the viewer typed", () => {
    const { entry } = draw();
    type("7", ".", "1");
    expect(entry()).toBe("7.1");
  });

  it("takes one period, and only after a digit", () => {
    const { entry } = draw();
    type(".");
    expect(entry()).toBeNull();
    type("5", ".", ".", "1");
    expect(entry()).toBe("5.1");
  });

  it("takes the number pad's decimal key as a period", () => {
    const { entry } = draw();
    type("5");
    press(",", { code: "NumpadDecimal" });
    expect(entry()).toBe("5.");
  });

  it("does not take Delete on the number pad as a period", () => {
    const { entry } = draw();
    type("5");
    press("Delete", { code: "NumpadDecimal" });
    expect(entry()).toBe("5");
  });

  it("stops taking digits once the number is longer than any channel's", () => {
    const { entry } = draw();
    type("1", "2", "3", "4", "5", "6", "7", "8");
    expect(entry()).toBe("123456");
  });

  it("with no match puts the digits away and changes nothing", () => {
    const { actions, entry } = draw();
    type("8");
    wait(NUMBER_ENTRY_MS);
    expect(entry()).toBeNull();
    expect(called(actions)).toEqual([]);

    type("7", ".", "2");
    wait(NUMBER_ENTRY_MS);
    expect(called(actions)).toEqual([]);
  });

  it("Esc puts the digits away without tuning", () => {
    const { actions, entry } = draw();
    type("7", "1");
    expect(press("Escape")).toBe(true);
    expect(entry()).toBeNull();
    wait(NUMBER_ENTRY_MS);
    expect(called(actions)).toEqual([]);
  });

  it("is put away, not tuned, when a prompt to answer comes up", () => {
    const { actions, show, entry } = draw();
    type("9");
    show(granted({ stillWatching: { asksAt: NOW, stopsAt: NOW + 60_000 } }));
    expect(entry()).toBeNull();
    wait(NUMBER_ENTRY_MS);
    expect(actions.tune).not.toHaveBeenCalled();
  });
});

/** A key of each kind on the sheet. */
const keys = [
  "m",
  "ArrowUp",
  "ArrowRight",
  "7",
  "g",
  "s",
  "c",
  "a",
  "p",
  "f",
  "?",
];
const every = [...keys, "Escape"];

describe("keys that are not shortcuts", () => {
  it.each(["ctrlKey", "altKey", "metaKey"])(
    "are any pressed with %s held",
    (modifier) => {
      const { actions, entry } = draw();
      for (const key of keys)
        expect(press(key, { [modifier]: true })).toBe(false);
      expect(entry()).toBeNull();
      expect(called(actions)).toEqual([]);
    },
  );

  it.each([
    ["a text field", '<input type="text">'],
    ["a search field", '<input type="search">'],
    ["a field with no type", "<input>"],
    ["a text area", "<textarea></textarea>"],
    ["a list to pick from", "<select><option>1</option></select>"],
    ["editable text", '<div contenteditable="true"></div>'],
  ])("are any pressed while typing in %s", (_, html) => {
    document.body.innerHTML = html;
    const field = document.body.firstElementChild!;
    // jsdom does not work out isContentEditable.
    if (field.hasAttribute("contenteditable")) {
      Object.defineProperty(field, "isContentEditable", { value: true });
    }
    const { actions, entry } = draw();
    for (const key of keys) expect(press(key, {}, field)).toBe(false);
    expect(entry()).toBeNull();
    expect(called(actions)).toEqual([]);
  });

  it("include none pressed on a slider or a button", () => {
    document.body.innerHTML = '<input type="range"><button>Mute</button>';
    const [slider, button] = document.body.children;
    const { actions } = draw();
    press("m", {}, slider);
    press("g", {}, button);
    expect(actions.setMuted).toHaveBeenCalledOnce();
    expect(actions.open).toHaveBeenCalledWith("guide");
  });

  it("are those something on the page has already used", () => {
    const { actions } = draw();
    const used = new KeyboardEvent("keydown", {
      key: "m",
      bubbles: true,
      cancelable: true,
    });
    used.preventDefault();
    act(() => void document.body.dispatchEvent(used));
    expect(actions.setMuted).not.toHaveBeenCalled();
  });

  it("are arrows pressed with Shift, which extends a selection", () => {
    const { actions } = draw();
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      expect(press(key, { shiftKey: true })).toBe(false);
    }
    expect(called(actions)).toEqual([]);
  });

  it("are toggles held down", () => {
    const { actions } = draw();
    for (const key of ["m", "g", "f", "s"]) press(key, { repeat: true });
    expect(called(actions)).toEqual([]);
  });
});

describe("while something else has the keyboard", () => {
  it.each([
    [
      "a channel that could not be tuned",
      granted({ failure: { channel: "9.1", error: tuneFailures.noSignal } }),
    ],
    [
      "all tuners busy",
      granted({
        failure: {
          channel: "9.1",
          error: tuneFailures.allTunersBusy,
        },
      }),
    ],
    [
      "Still watching?",
      granted({ stillWatching: { asksAt: NOW, stopsAt: NOW + 60_000 } }),
    ],
  ])("does nothing while %s is asked", (_, state) => {
    const { actions, entry } = draw(state);
    for (const key of every) expect(press(key)).toBe(false);
    wait(NUMBER_ENTRY_MS);
    expect(entry()).toBeNull();
    expect(called(actions)).toEqual([]);
  });

  it("works while Still watching? is not yet asked", () => {
    const { actions } = draw(
      granted({ stillWatching: { asksAt: NOW + 1, stopsAt: NOW + 60_000 } }),
    );
    press("m");
    expect(actions.setMuted).toHaveBeenCalledOnce();
  });

  it.each<[string, ScreenState | null]>([
    ["the page has not started", null],
    ["the page is private", scenes.private],
    ["the home server is offline", scenes.offline],
  ])("does nothing while %s", (_, state) => {
    const { actions } = draw(state);
    for (const key of every) expect(press(key)).toBe(false);
    wait(NUMBER_ENTRY_MS);
    expect(called(actions)).toEqual([]);
  });

  it("takes only the channel, sound and full screen keys while tuning", () => {
    const { actions, entry } = draw(granted({ tuning: "9.1" }));
    for (const key of ["g", "s", "c", "a", "p", "?"])
      expect(press(key)).toBe(false);
    expect(called(actions)).toEqual([]);

    for (const key of ["m", "ArrowUp", "ArrowDown", "ArrowRight", "f"]) {
      expect(press(key)).toBe(true);
    }
    type("5");
    expect(entry()).toBe("5");
    wait(NUMBER_ENTRY_MS);
    expect(actions.tune).toHaveBeenLastCalledWith("5.1");
  });
});

describe("on the real screen", () => {
  /** PlayerScreen with the hook, as the page draws it. */
  function Page({
    state,
    actions,
  }: {
    state: Granted;
    actions: PlayerActions;
  }) {
    const player = useShortcuts({
      state,
      actions,
      engine: null,
      video: null,
      logos: () => null,
    });
    return (
      <PlayerScreen
        layout="desktop"
        touch={false}
        state={player.state!}
        actions={player.actions}
        video={<div />}
      />
    );
  }

  it("Esc closes the shortcut sheet once", () => {
    const actions = fakeActions();
    render(
      <Page
        state={granted({ open: { panel: "shortcuts" } })}
        actions={actions}
      />,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), {
      key: "Escape",
    });
    expect(actions.close).toHaveBeenCalledOnce();
  });

  it("an arrow on the volume slider moves only the volume", () => {
    const actions = fakeActions();
    render(<Page state={granted()} actions={actions} />);
    fireEvent.keyDown(screen.getByRole("slider", { name: "Volume" }), {
      key: "ArrowRight",
    });
    expect(actions.tune).not.toHaveBeenCalled();
  });

  it("draws the digits in the number entry overlay", () => {
    const actions = fakeActions();
    render(<Page state={granted()} actions={actions} />);
    type("2", "3");
    expect(screen.getByText("23")).toBeInTheDocument();
  });
});

describe("the shortcut sheet", () => {
  const DIGITS = [..."0123456789"];
  const NAMED: Record<string, string> = {
    Up: "ArrowUp",
    Down: "ArrowDown",
    Left: "ArrowLeft",
    Right: "ArrowRight",
    Esc: "Escape",
  };
  /** The keys a line names, as `KeyboardEvent.key` gives them. */
  const keysOn = (line: string) =>
    line === "0 to 9"
      ? DIGITS
      : line.split(" / ").map((name) => NAMED[name] ?? name.toLowerCase());

  it("lists every shortcut, and every key it lists is one", () => {
    const listed = shortcutList.flatMap(({ keys }) => keysOn(keys));
    // The digits and Esc are taken before the shortcuts are looked at.
    const taken = [...SHORTCUTS.keys(), ...DIGITS, "Escape"];
    expect(listed.toSorted()).toEqual(taken.toSorted());
  });
});

describe("channelFor", () => {
  it("prefers the channel the digits are over one they start", () => {
    expect(channelFor("71", lineup("7.11", "7.1"))).toBe("7.1");
    expect(channelFor("7.1", lineup("7.11", "7.1"))).toBe("7.1");
    expect(channelFor("5007", lineup("5.1", "5007"))).toBe("5007");
    expect(channelFor("3", LINEUP)).toBeNull();
  });
});
