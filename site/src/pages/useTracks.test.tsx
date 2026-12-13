import type { StreamTracks } from "@discord-tv/shared";
import { scenes, streamTracks } from "@discord-tv/shared/fixtures";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { track } from "../analytics";
import type { PlayerActions, ScreenState } from "../player/PlayerScreen";
import type { VideoEngine, VideoState } from "../video";
import type { Player } from "./usePlayer";
import { useTracks } from "./useTracks";

vi.mock("../analytics", () => ({ track: vi.fn() }));

afterEach(() => {
  vi.mocked(track).mockClear();
});

// The hook between `usePlayer` and the screen, with the engine stood in for.
// The stand-in keeps the caption track it is told, as the real one does, and
// each test moves the stream along by hand.

const NO_TRACKS: StreamTracks = { captions: [], audio: [] };

/** Three caption tracks, so a choice other than the first can be kept. */
const threeCaptions: StreamTracks = {
  captions: [
    { id: "cc1", label: "CC1", language: null },
    { id: "cc2", label: "CC2", language: null },
    { id: "cc3", label: "CC3", language: null },
  ],
  audio: streamTracks.several.audio,
};

const grantedOn = (channel: string): ScreenState => ({
  ...scenes.playing,
  // What `usePlayer` gives: no tracks until this hook fills them.
  picture: { channel, tracks: NO_TRACKS, captionTrack: null, audioTrack: "" },
});

function fakePage() {
  let video: VideoState = {
    playback: "playing",
    held: false,
    muted: true,
    volume: 1,
    stream: null,
    captionTrack: null,
    fullScreen: false,
    pictureInPicture: false,
    canFullScreen: true,
    canPictureInPicture: true,
  };
  const actions = {
    setCaptionTrack: vi.fn(),
    setAudioTrack: vi.fn(),
  } as Partial<PlayerActions> as PlayerActions;
  /** True once the engine's state has changed and the page not yet drawn it. */
  let pending = false;
  const engine = {
    setCaptionTrack: vi.fn((id: string | null) => {
      video = { ...video, captionTrack: id };
      pending = true;
    }),
    setAudioTrack: vi.fn(),
  };
  let state: ScreenState = grantedOn("7.1");
  const playerNow = (): Player => ({
    state,
    actions,
    engine: engine as Partial<VideoEngine> as VideoEngine,
    video,
    logos: () => null,
  });

  const hook = renderHook((player: Player) => useTracks(player), {
    initialProps: playerNow(),
  });

  const page = {
    engine,
    actions,
    /** What the screen is handed. */
    get result(): Player {
      return hook.result.current;
    },
    get picture() {
      const shown = hook.result.current.state;
      return shown?.access === "granted" ? shown.picture : undefined;
    },
    /** Something happens, and the page draws until the engine is still. */
    act(happen: () => void) {
      act(happen);
      while (pending) {
        pending = false;
        act(() => hook.rerender(playerNow()));
      }
    },
    /** The engine's state changes, as `usePlayer` passes it on. */
    set(change: Partial<VideoState>) {
      page.act(() => {
        video = { ...video, ...change };
        hook.rerender(playerNow());
      });
    },
    /** The stream says what it carries. */
    carries(tracks: StreamTracks, audioTrack = tracks.audio[0]?.id ?? "") {
      page.set({ stream: { tracks, audioTrack } });
    },
    /** The page leaves the channel and starts another, as `usePlayer` does. */
    changeTo(channel: string) {
      state = grantedOn(channel);
      page.set({ stream: null });
    },
    choose(id: string | null) {
      page.act(() => hook.result.current.actions.setCaptionTrack(id));
    },
  };
  return page;
}

describe("useTracks", () => {
  it("lists what the stream carries", () => {
    const page = fakePage();
    expect(page.picture).toMatchObject({
      tracks: NO_TRACKS,
      captionTrack: null,
    });

    page.carries(streamTracks.several, "audio-2");

    expect(page.picture).toEqual({
      channel: "7.1",
      tracks: streamTracks.several,
      captionTrack: null,
      audioTrack: "audio-2",
    });
  });

  it("leaves a page with nothing on as it is", () => {
    const nothingOn: ScreenState = { access: "private" };
    const player: Player = {
      state: nothingOn,
      actions: {} as PlayerActions,
      engine: null,
      video: null,
      logos: () => null,
    };
    const { result } = renderHook(() => useTracks(player));

    expect(result.current.state).toBe(nothingOn);
  });

  it("shows the caption track chosen, and none with Off", () => {
    const page = fakePage();
    page.carries(threeCaptions);

    page.choose("cc2");
    expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc2");
    expect(page.picture?.captionTrack).toBe("cc2");

    page.choose(null);
    expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith(null);
    expect(page.picture?.captionTrack).toBeNull();
    // The page's own actions are not used for tracks: the engine is.
    expect(page.actions.setCaptionTrack).not.toHaveBeenCalled();
  });

  it("switches the sound through the engine", () => {
    const page = fakePage();
    page.carries(streamTracks.several);

    page.act(() => page.result.actions.setAudioTrack("audio-3"));

    expect(page.engine.setAudioTrack).toHaveBeenCalledWith("audio-3");
    expect(page.actions.setAudioTrack).not.toHaveBeenCalled();
    // The menu follows the stream, which says when it has switched.
    expect(page.picture?.audioTrack).toBe("audio-1");
    page.carries(streamTracks.several, "audio-3");
    expect(page.picture?.audioTrack).toBe("audio-3");
  });

  it("offers only Off on a channel with no captions, and its one sound", () => {
    const page = fakePage();
    page.carries({
      captions: [],
      audio: streamTracks.oneAudioTrack.audio,
    });

    expect(page.picture?.tracks).toEqual({
      captions: [],
      audio: streamTracks.oneAudioTrack.audio,
    });
    expect(page.picture?.captionTrack).toBeNull();
    expect(page.picture?.audioTrack).toBe("audio-1");
  });

  it("lists the new channel's tracks after a change of channel", () => {
    const page = fakePage();
    page.carries(streamTracks.several, "audio-2");

    page.changeTo("11.1");
    expect(page.picture).toEqual({
      channel: "11.1",
      tracks: NO_TRACKS,
      captionTrack: null,
      audioTrack: "",
    });

    page.carries(streamTracks.oneAudioTrack);
    expect(page.picture?.tracks).toEqual(streamTracks.oneAudioTrack);
    expect(page.picture?.audioTrack).toBe("audio-1");
  });

  describe("across a change of channel", () => {
    it("keeps captions on, with the same track where it is carried", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc3");

      page.changeTo("11.1");
      // Nothing is listed until the words arrive: the menu has Off chosen,
      // and the engine waits for the viewer's track.
      expect(page.picture?.captionTrack).toBeNull();
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc3");

      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBe("cc3");
    });

    it("shows the first track where the one chosen is not carried", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc3");

      page.changeTo("11.1");
      page.carries({
        captions: [threeCaptions.captions[0]!],
        audio: threeCaptions.audio,
      });
      expect(page.picture?.captionTrack).toBe("cc1");
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc1");

      // The viewer's own track, once it arrives, takes over again.
      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBe("cc3");
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc3");
    });

    it("keeps them on through a channel with none", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc1");

      page.changeTo("11.1");
      page.carries(streamTracks.noCaptions);
      expect(page.picture?.captionTrack).toBeNull();

      page.changeTo("5.1");
      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBe("cc1");
    });

    it("keeps them off", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc2");
      page.choose(null);

      page.changeTo("11.1");
      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBeNull();
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith(null);
    });
  });

  describe("a pick in the browser's own player, which the engine takes up", () => {
    it("is the viewer's new track, and the old one is not written back", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc1");
      const told = page.engine.setCaptionTrack.mock.calls.length;

      page.set({ captionTrack: "cc3" });
      expect(page.picture?.captionTrack).toBe("cc3");
      expect(page.engine.setCaptionTrack).toHaveBeenCalledTimes(told);

      // It is the choice from then on.
      page.changeTo("11.1");
      expect(page.engine.setCaptionTrack).toHaveBeenCalledTimes(told);
      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBe("cc3");
    });

    it("turns captions on from off", () => {
      const page = fakePage();
      page.carries(threeCaptions);

      page.set({ captionTrack: "cc2" });
      expect(page.picture?.captionTrack).toBe("cc2");
      expect(page.engine.setCaptionTrack).not.toHaveBeenCalled();
    });

    it("turns captions off with Off, and they stay off", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.choose("cc2");
      const told = page.engine.setCaptionTrack.mock.calls.length;

      page.set({ captionTrack: null });
      expect(page.picture?.captionTrack).toBeNull();
      expect(page.engine.setCaptionTrack).toHaveBeenCalledTimes(told);

      page.changeTo("11.1");
      page.carries(threeCaptions);
      expect(page.picture?.captionTrack).toBeNull();
    });

    it("is not taken from the engine's answer to the page arriving late", () => {
      const page = fakePage();
      page.carries({
        captions: [threeCaptions.captions[0]!],
        audio: threeCaptions.audio,
      });
      // The engine is told the first track while the viewer's is not listed,
      // and its answer is drawn together with the stream listing it.
      act(() => page.result.actions.setCaptionTrack("cc3"));
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc1");
      page.carries(threeCaptions);

      expect(page.picture?.captionTrack).toBe("cc3");
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc3");
    });

    it("leaves the page's own choices working after", () => {
      const page = fakePage();
      page.carries(threeCaptions);
      page.set({ captionTrack: "cc3" });

      page.choose("cc1");
      expect(page.engine.setCaptionTrack).toHaveBeenLastCalledWith("cc1");
      expect(page.picture?.captionTrack).toBe("cc1");
    });
  });

  it("tells the engine nothing it already has", () => {
    const page = fakePage();
    page.carries(threeCaptions);
    page.changeTo("11.1");
    page.carries(threeCaptions);

    expect(page.engine.setCaptionTrack).not.toHaveBeenCalled();
  });

  it("keeps the same actions while the picture changes", () => {
    const page = fakePage();
    page.carries(threeCaptions);
    const before = page.result;

    page.set({});

    expect(page.result.actions).toBe(before.actions);
  });

  describe("counting in Analytics", () => {
    const counted = () => vi.mocked(track).mock.calls;

    it("counts captions turned on and off, not a change of track", () => {
      const page = fakePage();
      page.carries(threeCaptions);

      page.choose("cc1");
      page.choose("cc2");
      page.choose(null);
      page.choose(null);

      expect(counted()).toEqual([
        ["captions_changed", { captions: "on" }],
        ["captions_changed", { captions: "off" }],
      ]);
    });

    it("counts captions turned on in the browser's own player", () => {
      const page = fakePage();
      page.carries(threeCaptions);

      page.set({ captionTrack: "cc2" });

      expect(counted()).toEqual([["captions_changed", { captions: "on" }]]);
    });

    it("counts a switch of sound, not the sound already playing", () => {
      const page = fakePage();
      page.carries(streamTracks.several, "audio-1");

      page.act(() => page.result.actions.setAudioTrack("audio-1"));
      expect(counted()).toEqual([]);
      page.act(() => page.result.actions.setAudioTrack("audio-3"));
      expect(counted()).toEqual([["audio_track_changed"]]);
    });
  });
});
