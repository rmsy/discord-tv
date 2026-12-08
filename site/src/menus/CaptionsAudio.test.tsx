import {
  fullChannels,
  scenes,
  streamTracks,
  type GrantedScene,
} from "@discord-tv/shared/fixtures";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  CaptionsAudio,
  captionsAudioId,
  TrackChoices,
  type CaptionsAudioProps,
} from "./CaptionsAudio";
import { SceneView } from "../dev/SceneView";

const actions = () => ({
  setCaptionTrack: vi.fn<CaptionsAudioProps["actions"]["setCaptionTrack"]>(),
  setAudioTrack: vi.fn<CaptionsAudioProps["actions"]["setAudioTrack"]>(),
  close: vi.fn<CaptionsAudioProps["actions"]["close"]>(),
});

function draw(props: Partial<CaptionsAudioProps> = {}) {
  render(
    <CaptionsAudio
      open
      tracks={streamTracks.several}
      captionTrack="cc1"
      audioTrack="audio-1"
      actions={actions()}
      {...props}
    />,
  );
}

/**
 * Holds the tracks in use as a page does, so a choice moves the check. The
 * control beside it stands for the chrome's Captions control.
 */
function Page({ spies }: { spies: CaptionsAudioProps["actions"] }) {
  const [open, setOpen] = useState(false);
  const [captionTrack, setCaptionTrack] = useState<string | null>(null);
  const [audioTrack, setAudioTrack] = useState("audio-1");
  return (
    <>
      <button
        aria-expanded={open}
        aria-controls={captionsAudioId}
        onClick={() => setOpen(!open)}
      >
        Captions
      </button>
      <button>Elsewhere</button>
      <CaptionsAudio
        open={open}
        tracks={streamTracks.several}
        captionTrack={captionTrack}
        audioTrack={audioTrack}
        actions={{
          setCaptionTrack: (id) => {
            spies.setCaptionTrack(id);
            setCaptionTrack(id);
          },
          setAudioTrack: (id) => {
            spies.setAudioTrack(id);
            setAudioTrack(id);
          },
          close: () => {
            spies.close();
            setOpen(false);
          },
        }}
      />
    </>
  );
}

/** Draws the page and opens the menu from its control, by mouse. */
async function openMenu() {
  const user = userEvent.setup();
  const spies = actions();
  render(<Page spies={spies} />);
  const control = screen.getByRole("button", { name: "Captions" });
  await user.click(control);
  return { user, spies, control };
}

const column = (name: "Captions" | "Audio") =>
  within(screen.getByRole("group", { name }));

/** Each entry of a column, and whether it carries the check. */
const entries = (name: "Captions" | "Audio") =>
  column(name)
    .getAllByRole("button")
    .map((entry) => [
      entry.textContent.trim(),
      entry.getAttribute("aria-pressed") === "true" &&
        entry.querySelector("svg") !== null,
    ]);

describe("what the menu lists", () => {
  it("is a dialog named for what it holds", () => {
    draw();
    const menu = screen.getByRole("dialog", { name: "Captions and audio" });
    expect(menu).toHaveAttribute("id", captionsAudioId);
    expect(
      within(menu)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual(["Captions", "Audio"]);
  });

  it("is not in the page while it is closed", () => {
    draw({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists Off and every caption track, and every audio track", () => {
    draw();
    expect(entries("Captions")).toEqual([
      ["Off", false],
      ["English", true],
      ["Spanish", false],
    ]);
    expect(entries("Audio")).toEqual([
      ["English", true],
      ["Spanish", false],
      ["Descriptive audio", false],
    ]);
  });

  it("shows only Off for a channel with no captions", () => {
    draw({ tracks: streamTracks.noCaptions, captionTrack: null });
    expect(entries("Captions")).toEqual([["Off", true]]);
    expect(entries("Audio")).toEqual([
      ["English", true],
      ["Spanish", false],
    ]);
  });

  it("shows the one audio track, checked", () => {
    draw({ tracks: streamTracks.oneAudioTrack, captionTrack: null });
    expect(entries("Audio")).toEqual([["English", true]]);
    expect(entries("Captions")).toEqual([
      ["Off", true],
      ["English", false],
    ]);
  });

  it("lets every label run onto a second line, as D30's longest needs", () => {
    draw({ tracks: streamTracks.everyAudioLabel, audioTrack: "audio-4" });
    expect(wrapping()).toEqual(everyLabel);
  });

  it("tells apart a caption track and an audio track with the same id", () => {
    const same = { id: "1", label: "English", language: "en" };
    draw({
      tracks: { captions: [same], audio: [same] },
      captionTrack: null,
      audioTrack: "1",
    });
    expect(entries("Captions")).toEqual([
      ["Off", true],
      ["English", false],
    ]);
    expect(entries("Audio")).toEqual([["English", true]]);
  });
});

/** The labels that may run onto a second line, in order. */
const wrapping = () =>
  [...document.querySelectorAll("[data-wrap]")].map(
    (label) => label.textContent,
  );

const { captions, audio } = streamTracks.everyAudioLabel;
const everyLabel = [
  "Off",
  ...[...captions, ...audio].map(({ label }) => label),
];

describe("choosing", () => {
  it("asks for the caption track and moves the check", async () => {
    const { user, spies } = await openMenu();

    await user.click(
      column("Captions").getByRole("button", { name: "Spanish" }),
    );
    expect(spies.setCaptionTrack).toHaveBeenLastCalledWith("cc3");
    expect(entries("Captions")).toEqual([
      ["Off", false],
      ["English", false],
      ["Spanish", true],
    ]);

    await user.click(column("Captions").getByRole("button", { name: "Off" }));
    expect(spies.setCaptionTrack).toHaveBeenLastCalledWith(null);
    expect(entries("Captions")).toEqual([
      ["Off", true],
      ["English", false],
      ["Spanish", false],
    ]);
    expect(spies.setAudioTrack).not.toHaveBeenCalled();
  });

  it("asks for the audio track and moves the check", async () => {
    const { user, spies } = await openMenu();

    await user.click(
      column("Audio").getByRole("button", { name: "Descriptive audio" }),
    );
    expect(spies.setAudioTrack).toHaveBeenLastCalledWith("audio-3");
    expect(entries("Audio")).toEqual([
      ["English", false],
      ["Spanish", false],
      ["Descriptive audio", true],
    ]);
    expect(spies.setCaptionTrack).not.toHaveBeenCalled();
  });

  it("stays open after a choice", async () => {
    const { user, spies } = await openMenu();

    await user.click(column("Audio").getByRole("button", { name: "Spanish" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(spies.close).not.toHaveBeenCalled();
  });
});

describe("closing", () => {
  it("closes on Esc and hands focus back to the control", async () => {
    const { user, spies, control } = await openMenu();

    await user.keyboard("{Escape}");
    expect(spies.close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(control).toHaveFocus();
  });

  it("closes on a click outside", async () => {
    const { user, spies } = await openMenu();

    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(spies.close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("leaves a press on its own control to that control", async () => {
    const { user, spies, control } = await openMenu();

    await user.click(control);
    expect(spies.close).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("by keyboard", () => {
  it("takes focus, reaches every entry in order and chooses with Enter or Space", async () => {
    const user = userEvent.setup();
    const spies = actions();
    render(<Page spies={spies} />);
    screen.getByRole("button", { name: "Captions" }).focus();
    await user.keyboard("{Enter}");
    const menu = screen.getByRole("dialog");
    expect(menu).toHaveFocus();

    const all = within(menu).getAllByRole("button");
    expect(all).toHaveLength(6);
    for (const entry of all) {
      await user.tab();
      expect(entry).toHaveFocus();
    }

    // Focus is on the last entry, "Descriptive audio".
    await user.keyboard("{Enter}");
    expect(spies.setAudioTrack).toHaveBeenLastCalledWith("audio-3");

    await user.tab({ shift: true });
    await user.keyboard(" ");
    expect(spies.setAudioTrack).toHaveBeenLastCalledWith("audio-2");
    expect(entries("Audio")).toEqual([
      ["English", false],
      ["Spanish", true],
      ["Descriptive audio", false],
    ]);
  });
});

describe("the two columns on their own", () => {
  it("draw without the menu around them", async () => {
    const user = userEvent.setup();
    const { setCaptionTrack, setAudioTrack } = actions();
    render(
      <TrackChoices
        tracks={streamTracks.several}
        captionTrack={null}
        audioTrack="audio-2"
        actions={{ setCaptionTrack, setAudioTrack }}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(entries("Audio")).toEqual([
      ["English", false],
      ["Spanish", true],
      ["Descriptive audio", false],
    ]);

    await user.click(
      column("Captions").getByRole("button", { name: "English" }),
    );
    expect(setCaptionTrack).toHaveBeenCalledExactlyOnceWith("cc1");
  });

  it("let every label run onto a second line", () => {
    render(
      <TrackChoices
        tracks={streamTracks.everyAudioLabel}
        captionTrack={null}
        audioTrack="audio-1"
        actions={actions()}
      />,
    );
    expect(wrapping()).toEqual(everyLabel);
  });
});

describe("where it sits", () => {
  /** The menu open on 55.12, the one channel with no guide data. */
  const noProgramme: GrantedScene = {
    ...scenes.captionsAudio,
    channels: fullChannels.channels,
    picture: { ...scenes.captionsAudio.picture!, channel: "55.12" },
  };

  const menuOver = (scene: GrantedScene) => {
    render(<SceneView scene={scene} layout="desktop" touch={false} />);
    return screen.getByRole("dialog", { name: "Captions and audio" });
  };

  // Nothing is laid out here: e2e/captionsAudioMenu.spec.ts measures it. The
  // stylesheet moves the menu down when it comes after a chrome marked as
  // having no programme, so this holds the screen to drawing it there.
  it("comes after the chrome's mark on a channel with no programme", () => {
    expect(menuOver(noProgramme).matches("[data-no-programme] ~ *")).toBe(true);
  });

  it("comes after no mark over a programme", () => {
    expect(
      menuOver(scenes.captionsAudio).matches("[data-no-programme] ~ *"),
    ).toBe(false);
  });
});
