import { scenes } from "@discord-tv/shared/fixtures";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Panel, PlayerActions } from "./PlayerScreen";
import { PlayerScreen } from "./PlayerScreen";

// A menu closes on a press outside it, except a press on the control that
// opened it, which is left to that control. These draw the real screen, so
// that the chrome's controls and the menus have to agree on that.

const noop = () => undefined;

/** Everything but opening and closing, which these tests leave alone. */
const rest: Omit<PlayerActions, "open" | "close"> = {
  tune: noop,
  stay: noop,
  play: noop,
  setMuted: noop,
  setVolume: noop,
  togglePictureInPicture: noop,
  toggleFullScreen: noop,
  setControls: noop,
  setDrawerTab: noop,
  toggleFavorite: noop,
  setGuideDay: noop,
  setCaptionTrack: noop,
  setAudioTrack: noop,
  keepWatching: noop,
  stop: noop,
  checkNow: noop,
};

/**
 * The page, as far as menus go: it opens and closes what it is asked to, and
 * tells `opened` each time it is asked to open something.
 */
function Page({ opened }: { opened: (panel: Panel) => void }) {
  const [open, setOpen] = useState<Panel | null>(null);
  const actions: PlayerActions = {
    ...rest,
    open: (panel) => {
      opened(panel);
      setOpen(panel);
    },
    close: () => setOpen(null),
  };
  const state = {
    ...scenes.playing,
    // The guide needs a window of its own. No control here should open it,
    // which `opened` shows.
    open: open && open !== "guide" ? { panel: open } : null,
  };
  return (
    <PlayerScreen
      layout="desktop"
      touch={false}
      state={state}
      actions={actions}
      video={<div />}
    />
  );
}

function draw() {
  const opened = vi.fn<(panel: Panel) => void>();
  render(<Page opened={opened} />);
  return { user: userEvent.setup(), opened };
}

const WATCHING = "Who is watching";
const CAPTIONS_AUDIO = "Captions and audio";

const button = (name: string) => screen.getByRole("button", { name });
const openMenus = () =>
  screen.getAllByRole("dialog").map((menu) => menu.getAttribute("aria-label"));

/** Each menu, and a control that opens it. */
const cases = [
  [WATCHING, "5 watching"],
  [CAPTIONS_AUDIO, "Captions"],
  [CAPTIONS_AUDIO, "Audio track"],
] as const;

describe("a menu's control", () => {
  it.each(cases)("%s: %s opens it", async (menu, control) => {
    const { user } = draw();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(button(control));
    expect(openMenus()).toEqual([menu]);
  });

  // The captions and audio menu has two controls, and either closes it.
  it.each([
    [WATCHING, "5 watching", "5 watching"],
    [CAPTIONS_AUDIO, "Captions", "Captions"],
    [CAPTIONS_AUDIO, "Audio track", "Audio track"],
    [CAPTIONS_AUDIO, "Captions", "Audio track"],
    [CAPTIONS_AUDIO, "Audio track", "Captions"],
  ] as const)(
    "%s: opened from %s, %s closes it and it stays closed",
    async (_menu, opener, control) => {
      const { user, opened } = draw();
      await user.click(button(opener));

      await user.click(button(control));
      expect(screen.queryByRole("dialog")).toBeNull();
      // Not closed and opened again by the same press.
      expect(opened).toHaveBeenCalledOnce();
      for (const name of [opener, control]) {
        expect(button(name)).toHaveAttribute("aria-expanded", "false");
      }
    },
  );
});

describe("the other menu's control", () => {
  const swaps = [
    [WATCHING, "5 watching", "Captions", CAPTIONS_AUDIO],
    [WATCHING, "5 watching", "Audio track", CAPTIONS_AUDIO],
    [CAPTIONS_AUDIO, "Captions", "5 watching", WATCHING],
    [CAPTIONS_AUDIO, "Audio track", "5 watching", WATCHING],
  ] as const;

  it.each(swaps)(
    "with %s open from %s, %s leaves only %s open",
    async (menu, opener, control, other) => {
      const { user } = draw();
      await user.click(button(opener));
      expect(openMenus()).toEqual([menu]);

      await user.click(button(control));
      expect(openMenus()).toEqual([other]);
    },
  );
});

describe("a press on a control that opens no menu", () => {
  it.each(cases)("%s: closes it", async (_menu, control) => {
    const { user } = draw();
    await user.click(button(control));

    await user.click(button("Full screen"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Esc", () => {
  it.each(cases)(
    "%s: closes it, with focus back on %s",
    async (_menu, control) => {
      const { user } = draw();
      await user.click(button(control));
      expect(button(control)).not.toHaveFocus();

      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(button(control)).toHaveFocus();
    },
  );
});
