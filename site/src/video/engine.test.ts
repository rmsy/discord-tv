import { ErrorDetails, ErrorTypes, Events, type HlsConfig } from "hls.js";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import { reportVideoError } from "../monitoring/video";
import {
  createVideoEngine,
  type VideoEngine,
  type VideoSource,
} from "./engine";
import type { VideoError } from "./errors";
import { sync, UNTIMED, UNTIMED_JUMP, type SyncStep } from "./sync";
import {
  fakeVideoElements,
  FakeTextTrack,
  hlsError,
  textTracksOf,
} from "./testing";

// hls.js is replaced by a stand-in that records what the engine asks of it
// and says what a test tells it to. Real playing is e2e/videoEngine.spec.ts.

const { FakeHls } = vi.hoisted(() => {
  interface Track {
    name: string;
    lang?: string;
  }
  type Listener = (event: string, data: unknown) => void;

  class FakeHls {
    static made: FakeHls[] = [];
    static supported = true;
    static isSupported = () => FakeHls.supported;

    listeners = new Map<string, Listener[]>();
    audioTracks: Track[] = [];
    chosen = -1;
    playingDate: Date | null = null;
    mainForwardBufferInfo: { len: number } | null = null;
    targetLatency: number | null = null;
    destroyed = false;
    source: string | null = null;
    media: HTMLMediaElement | null = null;
    recoveries = 0;

    constructor(readonly config: Record<string, unknown>) {
      FakeHls.made.push(this);
    }

    on(event: string, listener: Listener) {
      this.listeners.set(event, [
        ...(this.listeners.get(event) ?? []),
        listener,
      ]);
    }
    emit(event: string, data?: unknown) {
      for (const listener of this.listeners.get(event) ?? []) {
        listener(event, data);
      }
    }
    loadSource(url: string) {
      this.source = url;
    }
    attachMedia(media: HTMLMediaElement) {
      this.media = media;
    }
    recoverMediaError() {
      this.recoveries += 1;
    }
    destroy() {
      this.destroyed = true;
    }

    /** Each switch asked for, and how: see the engine's setAudioTrack. */
    switches: { to: number; keepingWhatPlays: boolean }[] = [];

    get audioTrack() {
      return this.chosen;
    }
    set audioTrack(index: number) {
      this.switchTo(index, false);
    }
    set nextAudioTrack(index: number) {
      this.switchTo(index, true);
    }
    switchTo(index: number, keepingWhatPlays: boolean) {
      this.switches.push({ to: index, keepingWhatPlays });
      this.chosen = index;
      this.emit("hlsAudioTrackSwitching");
    }

    /** The stream says what it carries. */
    carry(...tracks: Track[]) {
      this.audioTracks = tracks;
      this.chosen = 0;
      this.emit("hlsAudioTracksUpdated");
    }
  }
  return { FakeHls };
});

// Which errors go to Sentry, and how, is monitoring's to decide.
vi.mock("../monitoring/video", () => ({ reportVideoError: vi.fn() }));

vi.mock("hls.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("hls.js")>()),
  default: FakeHls,
}));
// Only the decision is the test's to make: the timing of what a change of
// speed costs is sync's own.
vi.mock("./sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./sync")>()),
  sync: vi.fn(),
}));

const SOURCE: VideoSource = {
  url: "https://home.test/hls/7.1/index.m3u8",
  serverTime: 1_800_000_000_000,
  targetDelayMs: 8000,
};
const ENGLISH = { name: "English", lang: "en" };
const SPANISH = { name: "Spanish", lang: "es" };

let play: Mock<() => Promise<void>>;
let pause: Mock<() => void>;
let engines: VideoEngine[] = [];

beforeEach(() => {
  vi.restoreAllMocks();
  ({ play, pause } = fakeVideoElements());
  vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: null });
  FakeHls.made = [];
  FakeHls.supported = true;
  vi.mocked(reportVideoError).mockClear();
});

afterEach(() => {
  for (const engine of engines) engine.destroy();
  engines = [];
  vi.useRealTimers();
});

function start(passcode = "open sesame") {
  const engine = createVideoEngine({ passcode });
  engines.push(engine);
  const errors: VideoError[] = [];
  engine.onError((error) => errors.push(error));
  const changes = vi.fn();
  engine.state.subscribe(changes);
  return { engine, errors, changes, tracks: textTracksOf(engine.video) };
}

/** An engine with a stream loaded, and the hls.js made for it. */
function playing() {
  const started = start();
  started.engine.load(SOURCE);
  return { ...started, hls: latestHls() };
}

type Playing = ReturnType<typeof playing>;

function latestHls() {
  const hls = FakeHls.made.at(-1);
  if (!hls) throw new Error("The engine made no hls.js");
  return hls;
}

const tell = (target: EventTarget, type: string) =>
  target.dispatchEvent(new Event(type));

/** As Safari moves the video into its own player, picture in picture, or back. */
function present(
  video: HTMLVideoElement,
  mode: "inline" | "fullscreen" | "picture-in-picture",
) {
  Object.defineProperty(video, "webkitPresentationMode", {
    value: mode,
    configurable: true,
  });
  tell(video, "webkitpresentationmodechanged");
}

/**
 * As a browser has the video: `readyState` 4 is enough loaded to play on,
 * and `reachesTo` is the end of what it can be moved to. jsdom has neither.
 */
function setVideo(
  video: HTMLVideoElement,
  {
    readyState = 4,
    seeking = false,
    reachesTo,
  }: { readyState?: number; seeking?: boolean; reachesTo?: number },
) {
  Object.defineProperty(video, "readyState", {
    value: readyState,
    configurable: true,
  });
  Object.defineProperty(video, "seeking", {
    value: seeking,
    configurable: true,
  });
  if (reachesTo === undefined) return;
  Object.defineProperty(video, "seekable", {
    value: { length: 1, start: () => 0, end: () => reachesTo },
    configurable: true,
  });
}

/** jsdom changes `paused` for nobody, and the engine only reads it. */
function setPaused(video: HTMLVideoElement, paused: boolean) {
  Object.defineProperty(video, "paused", { value: paused, configurable: true });
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

test("it starts muted and inline, so the picture may start without a click", () => {
  const { engine } = start();
  expect(engine.video.muted).toBe(true);
  expect(engine.video.autoplay).toBe(true);
  expect(engine.video.playsInline).toBe(true);
  expect(engine.state.get()).toMatchObject({
    playback: "idle",
    muted: true,
    stream: null,
    captionTrack: null,
  });
  expect(FakeHls.made).toHaveLength(0);
});

test("load plays the stream on the engine's own video element", () => {
  const { engine, hls } = playing();
  expect(hls.source).toBe(SOURCE.url);
  expect(hls.media).toBe(engine.video);
  expect(play).toHaveBeenCalledOnce();
  expect(engine.state.get().playback).toBe("loading");

  tell(engine.video, "playing");
  expect(engine.state.get().playback).toBe("playing");
  tell(engine.video, "waiting");
  expect(engine.state.get().playback).toBe("waiting");
  tell(engine.video, "playing");
  expect(engine.state.get().playback).toBe("playing");
});

test("the stream is played as one with no end, so that Safari says LIVE", () => {
  // The video's length itself is hls.js's and the browser's to set:
  // e2e/videoEngine.spec.ts reads it.
  expect(playing().hls.config.liveDurationInfinity).toBe(true);
});

test("waiting before the first picture is still loading", () => {
  const { engine } = playing();
  tell(engine.video, "waiting");
  expect(engine.state.get().playback).toBe("loading");
});

test("a second stream replaces the first on the same video element", () => {
  const { engine, hls: first } = playing();
  const video = engine.video;
  first.carry(ENGLISH, SPANISH);

  engine.load({ ...SOURCE, url: "https://home.test/hls/9.1/index.m3u8" });
  const second = latestHls();
  expect(first.destroyed).toBe(true);
  expect(second).not.toBe(first);
  expect(second.media).toBe(video);
  // The first stream's tracks are not the second's.
  expect(engine.state.get()).toMatchObject({
    playback: "loading",
    stream: null,
  });
});

test("stop lets go of the stream and keeps the viewer's choices", () => {
  const { engine, hls } = playing();
  engine.setMuted(false);
  engine.setCaptionTrack("cc1");

  engine.stop();
  expect(hls.destroyed).toBe(true);
  expect(engine.state.get()).toMatchObject({
    playback: "idle",
    stream: null,
    captionTrack: "cc1",
  });
  expect(engine.video.muted).toBe(false);
});

// ---------------------------------------------------------------------------
// The passcode
// ---------------------------------------------------------------------------

/** What the engine does to one of hls.js's requests. */
function opened(hls: InstanceType<typeof FakeHls>, url: string) {
  const open = vi.fn();
  const { xhrSetup } = hls.config as Partial<HlsConfig>;
  // The engine reads the address alone.
  void xhrSetup?.({ open } as unknown as XMLHttpRequest, url, {} as never);
  return open.mock.calls;
}

test("every playlist and segment request carries the passcode in its query", () => {
  const { hls } = playing();
  for (const url of [
    "https://home.test/hls/7.1/index.m3u8",
    "https://home.test/hls/7.1/0/index.m3u8",
    "https://home.test/hls/7.1/2/seg_00012.ts",
  ]) {
    expect(opened(hls, url)).toEqual([
      ["GET", `${url}?passcode=open%20sesame`, true],
    ]);
  }
});

test("the passcode is written the way the contract writes it", () => {
  start("a&b=c/d é+");
  engines.at(-1)?.load(SOURCE);
  expect(opened(latestHls(), "https://home.test/hls/7.1/a.ts?x=1")).toEqual([
    [
      "GET",
      "https://home.test/hls/7.1/a.ts?x=1&passcode=a%26b%3Dc%2Fd%20%C3%A9%2B",
      true,
    ],
  ]);
});

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

test("the audio tracks are listed as the stream names them", () => {
  const { engine, hls } = playing();
  expect(engine.state.get().stream).toBeNull();

  hls.carry(ENGLISH, SPANISH, { name: "Audio" });
  expect(engine.state.get().stream).toEqual({
    tracks: {
      captions: [],
      audio: [
        { id: "0", label: "English", language: "en" },
        { id: "1", label: "Spanish", language: "es" },
        { id: "2", label: "Audio", language: null },
      ],
    },
    audioTrack: "0",
  });
});

test("changing the audio track asks hls.js to keep what is playing, and the state follows", () => {
  const { engine, hls } = playing();
  hls.carry(ENGLISH, SPANISH);

  engine.setAudioTrack("1");
  expect(hls.switches).toEqual([{ to: 1, keepingWhatPlays: true }]);
  expect(engine.state.get().stream?.audioTrack).toBe("1");
});

test("the audio track already playing is not asked for again", () => {
  const { engine, hls } = playing();
  hls.carry(ENGLISH, SPANISH);
  engine.setAudioTrack("0");
  expect(hls.switches).toEqual([]);
});

test("an audio track the stream does not have is not asked for", () => {
  const { engine, hls } = playing();
  hls.carry(ENGLISH, SPANISH);
  engine.setAudioTrack("7");
  engine.setAudioTrack("cc1");
  expect(hls.switches).toEqual([]);
  expect(engine.state.get().stream?.audioTrack).toBe("0");
});

test("a caption track is listed once its first words arrive", () => {
  const { engine, hls, tracks } = playing();
  hls.carry(ENGLISH);
  expect(engine.state.get().stream?.tracks.captions).toEqual([]);

  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  expect(engine.state.get().stream?.tracks.captions).toEqual([
    { id: "cc1", label: "CC1", language: null },
  ]);
  tracks.add(new FakeTextTrack("CC3"));
  expect(
    engine.state.get().stream?.tracks.captions.map(({ id }) => id),
  ).toEqual(["cc1", "cc3"]);

  tracks.remove(cc1);
  expect(
    engine.state.get().stream?.tracks.captions.map(({ id }) => id),
  ).toEqual(["cc3"]);
});

test("hls.js is told to call the caption slots what a television does", () => {
  const { hls } = playing();
  expect(hls.config).toMatchObject({
    captionsTextTrack1Label: "CC1",
    captionsTextTrack1LanguageCode: "",
    captionsTextTrack2Label: "CC2",
    captionsTextTrack3Label: "CC3",
    captionsTextTrack4Label: "CC4",
  });
});

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

test("captions are off until chosen, and the page then draws the chosen track's rows", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  cc1.show({ text: "THIRD AND LONG", line: 15 });
  expect(engine.captions.get().rows).toEqual([]);

  engine.setCaptionTrack("cc1");
  expect(engine.state.get().captionTrack).toBe("cc1");
  expect(engine.captions.get().rows).toEqual(["THIRD AND LONG"]);
  // The browser is not asked to draw them as well.
  expect(cc1.mode).toBe("hidden");

  cc1.show(
    { text: "AND HE TAKES IT", line: 15 },
    { text: "THIRD AND LONG", line: 14 },
  );
  expect(engine.captions.get().rows).toEqual([
    "THIRD AND LONG",
    "AND HE TAKES IT",
  ]);

  engine.setCaptionTrack(null);
  expect(engine.captions.get().rows).toEqual([]);
  expect(engine.state.get().captionTrack).toBeNull();
});

test("only the chosen track is drawn", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc3");
  cc1.show({ text: "ENGLISH", line: 15 });
  expect(engine.captions.get().rows).toEqual([]);
  cc3.show({ text: "ESPAÑOL", line: 15 });
  expect(engine.captions.get().rows).toEqual(["ESPAÑOL"]);
});

test("a track the browser turns on by itself is turned back", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc1");

  tracks.setMode(cc3, "showing");
  expect(cc3.mode).toBe("hidden");
  tracks.setMode(cc1, "showing");
  expect(cc1.mode).toBe("hidden");
  // A track that is added already showing, too.
  const cc2 = new FakeTextTrack("CC2");
  cc2.mode = "showing";
  tracks.add(cc2);
  expect(cc2.mode).toBe("hidden");
});

test("the choice of captions outlasts a change of stream", () => {
  const { engine, hls, tracks } = playing();
  const before = tracks.add(new FakeTextTrack("CC1"));
  engine.setCaptionTrack("cc1");
  before.show({ text: "ON THE OLD CHANNEL", line: 15 });

  engine.load(SOURCE);
  // hls.js takes its tracks away with the stream.
  expect(hls.destroyed).toBe(true);
  tracks.remove(before);
  expect(engine.captions.get().rows).toEqual([]);
  expect(engine.state.get().captionTrack).toBe("cc1");

  const after = tracks.add(new FakeTextTrack("CC1"));
  after.show({ text: "ON THE NEW CHANNEL", line: 15 });
  expect(engine.captions.get().rows).toEqual(["ON THE NEW CHANNEL"]);
});

test("while Safari shows the video on its own, the browser draws the captions", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc1");
  cc1.show({ text: "THIRD AND LONG", line: 15 });

  present(engine.video, "fullscreen");
  expect(engine.state.get().fullScreen).toBe(true);
  expect(cc1.mode).toBe("showing");
  expect(cc3.mode).toBe("hidden");
  expect(engine.captions.get().rows).toEqual([]);

  present(engine.video, "inline");
  expect(engine.state.get().fullScreen).toBe(false);
  expect(cc1.mode).toBe("hidden");
  expect(engine.captions.get().rows).toEqual(["THIRD AND LONG"]);

  // With captions off, nothing shows there either.
  engine.setCaptionTrack(null);
  present(engine.video, "picture-in-picture");
  expect(engine.state.get().pictureInPicture).toBe(true);
  expect(cc1.mode).toBe("hidden");
});

// What the viewer picks in the phone's own player (issue 243). There Safari
// turns the picked track on and every other off, as `disabled`.

test("a track picked in the phone's own player becomes the choice, back on the page too", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  present(engine.video, "fullscreen");

  cc1.mode = "disabled";
  tracks.setMode(cc3, "showing");
  expect(engine.state.get().captionTrack).toBe("cc3");
  expect(cc3.mode).toBe("showing");
  expect(cc1.mode).toBe("hidden");

  // Another, then.
  cc3.mode = "disabled";
  tracks.setMode(cc1, "showing");
  expect(engine.state.get().captionTrack).toBe("cc1");
  expect(cc1.mode).toBe("showing");
  expect(cc3.mode).toBe("hidden");

  present(engine.video, "inline");
  cc1.show({ text: "THIRD AND LONG", line: 15 });
  expect(engine.state.get().captionTrack).toBe("cc1");
  expect(engine.captions.get().rows).toEqual(["THIRD AND LONG"]);
  expect(cc1.mode).toBe("hidden");
});

test("Off picked in the phone's own player turns captions off", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc1");
  present(engine.video, "fullscreen");

  tracks.setMode(cc1, "disabled");
  expect(engine.state.get().captionTrack).toBeNull();

  present(engine.video, "inline");
  cc1.show({ text: "THIRD AND LONG", line: 15 });
  expect(engine.state.get().captionTrack).toBeNull();
  expect(engine.captions.get().rows).toEqual([]);
});

test("a pick that no event told of is read on the way out of the phone's player", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc1");
  present(engine.video, "fullscreen");

  cc1.mode = "disabled";
  cc3.mode = "showing";
  // Its words arriving do not undo it.
  cc3.show({ text: "ESPAÑOL", line: 15 });
  expect(cc3.mode).toBe("showing");
  present(engine.video, "inline");
  expect(engine.state.get().captionTrack).toBe("cc3");
  expect(cc3.mode).toBe("hidden");
  expect(engine.captions.get().rows).toEqual(["ESPAÑOL"]);

  // And Off, the same way.
  present(engine.video, "fullscreen");
  cc3.mode = "disabled";
  present(engine.video, "inline");
  expect(engine.state.get().captionTrack).toBeNull();
});

test("the engine's own setting of the tracks is not taken for the viewer's pick", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  tracks.add(new FakeTextTrack("CC3"));
  engine.setCaptionTrack("cc1");

  // Going there and back, with the change events the engine's own writes
  // send arriving after.
  present(engine.video, "fullscreen");
  tell(tracks, "change");
  expect(engine.state.get().captionTrack).toBe("cc1");
  present(engine.video, "inline");
  tell(tracks, "change");
  expect(engine.state.get().captionTrack).toBe("cc1");

  // Chosen on the page while the video is out on its own, as in a Mac's
  // picture in picture.
  present(engine.video, "picture-in-picture");
  engine.setCaptionTrack(null);
  tell(tracks, "change");
  expect(engine.state.get().captionTrack).toBeNull();
  engine.setCaptionTrack("cc3");
  tell(tracks, "change");
  expect(engine.state.get().captionTrack).toBe("cc3");
  expect(cc1.mode).toBe("hidden");
});

test("a chosen track the stream has not listed yet is not taken for Off", () => {
  const { engine, tracks } = playing();
  tracks.add(new FakeTextTrack("CC1"));
  engine.setCaptionTrack("cc3");
  present(engine.video, "fullscreen");

  tell(tracks, "change");
  expect(engine.state.get().captionTrack).toBe("cc3");

  // Nor is it once its words arrive and hls.js adds it, not yet shown.
  const cc3 = tracks.add(new FakeTextTrack("CC3"));
  expect(engine.state.get().captionTrack).toBe("cc3");
  expect(cc3.mode).toBe("showing");
  present(engine.video, "inline");
  expect(engine.state.get().captionTrack).toBe("cc3");
});

test("on the page, a track the browser turns on is still turned back", () => {
  const { engine, tracks } = playing();
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  present(engine.video, "fullscreen");
  present(engine.video, "inline");

  tracks.setMode(cc1, "showing");
  expect(engine.state.get().captionTrack).toBeNull();
  expect(cc1.mode).toBe("hidden");
});

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

test("mute and volume reach the video, and the state follows what it reports", () => {
  const { engine } = playing();
  engine.setMuted(false);
  expect(engine.video.muted).toBe(false);
  engine.setVolume(0.4);
  expect(engine.video.volume).toBeCloseTo(0.4);
  tell(engine.video, "volumechange");
  expect(engine.state.get()).toMatchObject({ muted: false, volume: 0.4 });

  engine.setMuted(true);
  tell(engine.video, "volumechange");
  expect(engine.state.get().muted).toBe(true);
});

test("a volume outside 0 to 1 is brought inside", () => {
  const { engine } = playing();
  engine.setVolume(3);
  expect(engine.video.volume).toBe(1);
  engine.setVolume(-1);
  expect(engine.video.volume).toBe(0);
});

test("when the browser will not start with sound, the picture starts muted", async () => {
  const { engine } = start();
  engine.setMuted(false);
  play.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));

  engine.load(SOURCE);
  await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  expect(engine.video.muted).toBe(true);
});

test("a start that was interrupted is not a reason to mute", async () => {
  const { engine } = start();
  engine.setMuted(false);
  play.mockRejectedValueOnce(new DOMException("moved on", "AbortError"));

  engine.load(SOURCE);
  await Promise.resolve();
  await Promise.resolve();
  expect(play).toHaveBeenCalledOnce();
  expect(engine.video.muted).toBe(false);
});

// ---------------------------------------------------------------------------
// Staying on
// ---------------------------------------------------------------------------

test("a picture that something paused starts again", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  setPaused(engine.video, true);

  tell(engine.video, "pause");
  expect(engine.state.get().playback).toBe("paused");
  expect(play).toHaveBeenCalledTimes(2);
  tell(engine.video, "playing");
  expect(engine.state.get().playback).toBe("playing");

  // Paused again at once: it waits out the second, so that the two cannot
  // chase each other, and then tries once.
  tell(engine.video, "pause");
  tell(engine.video, "pause");
  vi.advanceTimersByTime(999);
  expect(play).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(play).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(5000);
  expect(play).toHaveBeenCalledTimes(3);
});

test("a try that is waiting goes with the stream", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  setPaused(engine.video, true);
  tell(engine.video, "pause");

  engine.stop();
  vi.advanceTimersByTime(5000);
  expect(play).toHaveBeenCalledOnce();
});

test("a picture that started by itself while a try waited is left alone", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  setPaused(engine.video, true);
  tell(engine.video, "pause");

  setPaused(engine.video, false);
  vi.advanceTimersByTime(5000);
  expect(play).toHaveBeenCalledOnce();
});

test("the pause at the end of a stream is not undone", () => {
  const { engine } = playing();
  setPaused(engine.video, true);
  Object.defineProperty(engine.video, "ended", { value: true });
  tell(engine.video, "pause");
  expect(engine.state.get().playback).toBe("loading");
  expect(play).toHaveBeenCalledOnce();
});

test("a browser that will not start even a muted picture leaves it paused for the viewer", async () => {
  const { engine } = start();
  play.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
  engine.load(SOURCE);
  await vi.waitFor(() => expect(engine.state.get().playback).toBe("paused"));
  expect(play).toHaveBeenCalledOnce();

  // The viewer's click or tap starts it, with no waiting.
  setPaused(engine.video, true);
  engine.resume();
  expect(play).toHaveBeenCalledTimes(2);
});

test("resume does nothing to a moving picture, or with no stream", () => {
  const { engine } = start();
  setPaused(engine.video, true);
  engine.resume();
  expect(play).not.toHaveBeenCalled();

  engine.load(SOURCE);
  setPaused(engine.video, false);
  engine.resume();
  expect(play).toHaveBeenCalledOnce();
});

test("it does not start again behind another tab, and does when the viewer is back", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  setPaused(engine.video, true);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);

  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledOnce();

  hidden.mockReturnValue(false);
  tell(document, "visibilitychange");
  expect(play).toHaveBeenCalledTimes(2);
});

// A pause made in a picture in picture window is the viewer's (issue 383).

test("a picture paused in picture in picture stays stopped until the viewer starts it", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");

  // Closing the window: Safari pauses, and the window goes.
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  present(engine.video, "inline");
  expect(engine.state.get()).toMatchObject({ playback: "paused", held: true });
  // Not once the window has gone, and not when the viewer is back in Safari.
  vi.advanceTimersByTime(5000);
  tell(document, "visibilitychange");
  expect(play).toHaveBeenCalledOnce();

  engine.resume();
  expect(play).toHaveBeenCalledTimes(2);
  setPaused(engine.video, false);
  tell(engine.video, "playing");
  expect(engine.state.get()).toMatchObject({
    playback: "playing",
    held: false,
  });
});

test("a pause told just after the window has gone stays too", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");
  vi.advanceTimersByTime(5000);

  present(engine.video, "inline");
  vi.advanceTimersByTime(999);
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  vi.advanceTimersByTime(5000);
  expect(engine.state.get()).toMatchObject({ playback: "paused", held: true });
  expect(play).toHaveBeenCalledOnce();
});

test("a pause well after the window has gone is undone like any other", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");
  present(engine.video, "inline");
  vi.advanceTimersByTime(1000);

  setPaused(engine.video, true);
  tell(engine.video, "pause");
  // Paused for a moment, with nothing for the viewer to do.
  expect(engine.state.get()).toMatchObject({ playback: "paused", held: false });
  expect(play).toHaveBeenCalledTimes(2);
});

test("a browser that names the window the standard way is heard as well", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  Object.defineProperty(document, "pictureInPictureElement", {
    value: engine.video,
    configurable: true,
  });
  try {
    tell(engine.video, "enterpictureinpicture");
    setPaused(engine.video, true);
    tell(engine.video, "pause");
  } finally {
    Reflect.deleteProperty(document, "pictureInPictureElement");
  }
  tell(engine.video, "leavepictureinpicture");
  vi.advanceTimersByTime(5000);
  expect(engine.state.get().playback).toBe("paused");
  expect(play).toHaveBeenCalledOnce();
});

test("a picture started again from the window's own button is no longer held", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");
  setPaused(engine.video, true);
  tell(engine.video, "pause");

  setPaused(engine.video, false);
  tell(engine.video, "playing");
  expect(engine.state.get().playback).toBe("playing");
  present(engine.video, "inline");
  vi.advanceTimersByTime(5000);

  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledTimes(2);
});

test("the pause on the way out of an iPhone's full screen is still undone", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "fullscreen");
  vi.advanceTimersByTime(5000);

  // As the phone told it in issue 242: the change of place, then the pause.
  present(engine.video, "inline");
  vi.advanceTimersByTime(300);
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledTimes(2);
});

test("the pause on the way from full screen into the window is still undone", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "fullscreen");
  vi.advanceTimersByTime(5000);

  present(engine.video, "picture-in-picture");
  vi.advanceTimersByTime(300);
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(engine.state.get().held).toBe(false);
  expect(play).toHaveBeenCalledTimes(2);
});

test("a held picture stays held when the viewer's start fails", async () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");
  setPaused(engine.video, true);
  tell(engine.video, "pause");

  play.mockRejectedValueOnce(new DOMException("moved on", "AbortError"));
  engine.resume();
  await vi.advanceTimersByTimeAsync(0);
  expect(engine.state.get()).toMatchObject({ playback: "paused", held: true });
});

test("a new stream is not held for the one before", () => {
  vi.useFakeTimers();
  const { engine } = playing();
  vi.advanceTimersByTime(5000);
  present(engine.video, "picture-in-picture");
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  present(engine.video, "inline");
  vi.advanceTimersByTime(5000);

  engine.load(SOURCE);
  expect(engine.state.get().held).toBe(false);
  expect(play).toHaveBeenCalledTimes(2);
  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1000);
  expect(play).toHaveBeenCalledTimes(3);
});

test("with no stream loaded, a pause is left alone", () => {
  const { engine } = start();
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(play).not.toHaveBeenCalled();
});

test("unmuting starts a picture the browser was holding back", () => {
  const { engine } = playing();
  setPaused(engine.video, true);
  engine.setMuted(false);
  expect(play).toHaveBeenCalledTimes(2);
});

// ---------------------------------------------------------------------------
// A stuck picture
// ---------------------------------------------------------------------------

/**
 * A picture playing at 20 s with 3 s of the stream loaded ahead, a while
 * after it started, so that the engine may start it again at once.
 */
function playingAt20() {
  vi.useFakeTimers();
  const started = playing();
  const { engine, hls } = started;
  vi.advanceTimersByTime(5000);
  hls.mainForwardBufferInfo = { len: 3 };
  engine.video.currentTime = 20;
  setPaused(engine.video, false);
  tell(engine.video, "playing");
  return started;
}

/** Moves the picture on by a quarter of a second every quarter of a second. */
function keepMoving(video: HTMLVideoElement, ms: number) {
  for (let left = ms; left > 0; left -= 250) {
    video.currentTime += 0.25;
    vi.advanceTimersByTime(250);
  }
}

test("a picture that stands still after leaving an iPhone's full screen is moved on, then left for the viewer", () => {
  const { engine } = playingAt20();
  // What the phone did (issue 242): it paused the video, the engine played
  // it, and the video said it played, but the picture stood still with the
  // stream still loading ahead of it.
  tell(engine.video, "webkitendfullscreen");
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledTimes(2);
  setPaused(engine.video, false);
  tell(engine.video, "play");
  tell(engine.video, "playing");

  // The pause it came back from takes a moment, so that is not stuck.
  vi.advanceTimersByTime(750);
  expect(engine.video.currentTime).toBe(20);

  // Stuck: moved on a step, which is not the picture moving.
  vi.advanceTimersByTime(500);
  expect(engine.video.currentTime).toBeCloseTo(20.1);
  expect(play).toHaveBeenCalledTimes(2);
  expect(pause).not.toHaveBeenCalled();

  // Still stuck: paused, and it reads paused, so the page asks for a tap.
  vi.advanceTimersByTime(750);
  expect(pause).not.toHaveBeenCalled();
  vi.advanceTimersByTime(250);
  expect(pause).toHaveBeenCalledOnce();
  expect(engine.state.get().playback).toBe("paused");
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  vi.advanceTimersByTime(10_000);
  expect(play).toHaveBeenCalledTimes(2);

  // The viewer's tap plays it, and it is watched afresh.
  engine.resume();
  expect(play).toHaveBeenCalledTimes(3);
  setPaused(engine.video, false);
  tell(engine.video, "playing");
  vi.advanceTimersByTime(1250);
  expect(engine.video.currentTime).toBeCloseTo(20.2);
  expect(pause).toHaveBeenCalledOnce();
});

test("a stuck picture that moves again is watched afresh", () => {
  const { engine } = playingAt20();
  vi.advanceTimersByTime(1250);
  expect(engine.video.currentTime).toBeCloseTo(20.1);

  keepMoving(engine.video, 5000);
  expect(pause).not.toHaveBeenCalled();

  // Stuck again later: it is moved on again, not paused.
  const at = engine.video.currentTime;
  vi.advanceTimersByTime(1250);
  expect(engine.video.currentTime).toBeCloseTo(at + 0.1);
  expect(pause).not.toHaveBeenCalled();
});

test("a moving picture is left alone", () => {
  const { engine } = playingAt20();
  keepMoving(engine.video, 10_000);
  expect(engine.video.currentTime).toBeCloseTo(30);
  expect(pause).not.toHaveBeenCalled();
  expect(play).toHaveBeenCalledOnce();
});

test.each([
  [
    "waits for more of the stream",
    ({ engine, hls }: Playing) => {
      hls.mainForwardBufferInfo = { len: 0.2 };
      tell(engine.video, "waiting");
    },
  ],
  [
    "has little of the stream loaded ahead",
    ({ hls }: Playing) => {
      hls.mainForwardBufferInfo = { len: 0.2 };
    },
  ],
  [
    "has nothing of the stream loaded ahead",
    ({ hls }: Playing) => {
      hls.mainForwardBufferInfo = null;
    },
  ],
  [
    "is paused",
    ({ engine }: Playing) => {
      setPaused(engine.video, true);
    },
  ],
  [
    "is seeking",
    ({ engine }: Playing) => {
      Object.defineProperty(engine.video, "seeking", { value: true });
    },
  ],
  [
    "is behind another tab",
    () => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    },
  ],
  ["has stopped", ({ engine }: Playing) => engine.stop()],
])("a picture that stands still while it %s is not stuck", (_, make) => {
  const started = playingAt20();
  make(started);
  vi.advanceTimersByTime(10_000);
  expect(started.engine.video.currentTime).toBe(20);
  expect(pause).not.toHaveBeenCalled();
  expect(play).toHaveBeenCalledOnce();
});

test("a picture left waiting with the stream loaded ahead of it is stuck", () => {
  const { engine } = playingAt20();
  tell(engine.video, "waiting");
  vi.advanceTimersByTime(1250);
  expect(engine.video.currentTime).toBeCloseTo(20.1);

  // The step on left it waiting, and it is still left for the viewer.
  tell(engine.video, "waiting");
  vi.advanceTimersByTime(1000);
  expect(pause).toHaveBeenCalledOnce();
  expect(engine.state.get().playback).toBe("paused");
});

test.each([
  [
    "a jump sync asks for",
    (video: HTMLVideoElement) => (video.currentTime += 4),
  ],
  [
    "the browser rounding the step",
    (video: HTMLVideoElement) => (video.currentTime = 20.0999),
  ],
])("%s is not the picture playing again", (_, change) => {
  const { engine } = playingAt20();
  vi.advanceTimersByTime(1250);
  expect(engine.video.currentTime).toBeCloseTo(20.1);

  change(engine.video);
  vi.advanceTimersByTime(1250);
  expect(pause).toHaveBeenCalledOnce();
  expect(engine.state.get().playback).toBe("paused");
});

test("a held picture started by the phone's own controls starts again by itself after a pause", () => {
  const { engine } = playingAt20();
  vi.advanceTimersByTime(2250);
  expect(engine.state.get().playback).toBe("paused");
  setPaused(engine.video, true);
  tell(engine.video, "pause");

  setPaused(engine.video, false);
  tell(engine.video, "playing");
  keepMoving(engine.video, 5000);
  setPaused(engine.video, true);
  tell(engine.video, "pause");
  expect(play).toHaveBeenCalledTimes(2);
});

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

test.each([
  ["unauthorized", ErrorTypes.NETWORK_ERROR, { fatal: false, status: 401 }],
  ["ended", ErrorTypes.NETWORK_ERROR, { status: 404 }],
  ["unreachable", ErrorTypes.NETWORK_ERROR, {}],
  ["media", ErrorTypes.MUX_ERROR, {}],
] as const)(
  "an error is reported as %s, with the stream already let go, and to monitoring",
  (kind, type, details) => {
    const { engine, errors, hls } = playing();
    hls.carry(ENGLISH);
    let playbackWhenTold: string | null = null;
    engine.onError(() => (playbackWhenTold = engine.state.get().playback));

    hls.emit(Events.ERROR, hlsError(type, details));
    expect(errors).toEqual([{ kind }]);
    expect(reportVideoError).toHaveBeenCalledExactlyOnceWith(
      kind,
      expect.objectContaining({ details: ErrorDetails.FRAG_LOAD_ERROR }),
    );
    expect(hls.destroyed).toBe(true);
    expect(playbackWhenTold).toBe("idle");
    expect(engine.state.get()).toMatchObject({
      playback: "idle",
      stream: null,
    });
  },
);

test("a stream that says it is over, or one the browser cannot play at all, is reported without hls.js's word", () => {
  const { engine } = playing();
  tell(engine.video, "ended");
  FakeHls.supported = false;
  engine.load(SOURCE);
  expect(vi.mocked(reportVideoError).mock.calls).toEqual([
    ["ended", undefined],
    ["media", undefined],
  ]);
});

test("an error hls.js is still working on is not reported", () => {
  const { errors, hls } = playing();
  hls.emit(
    Events.ERROR,
    hlsError(ErrorTypes.NETWORK_ERROR, { fatal: false, status: 404 }),
  );
  hls.emit(Events.ERROR, hlsError(ErrorTypes.MEDIA_ERROR, { fatal: false }));
  expect(errors).toEqual([]);
  expect(hls.destroyed).toBe(false);
  expect(reportVideoError).not.toHaveBeenCalled();
});

const decoderError = () =>
  hlsError(ErrorTypes.MEDIA_ERROR, {
    details: ErrorDetails.BUFFER_STALLED_ERROR,
  });

test("a decoder that fails is restarted, and failing again at once is a media error", () => {
  vi.useFakeTimers();
  const { engine, errors, hls } = playing();
  hls.emit(Events.ERROR, decoderError());
  expect(hls.recoveries).toBe(1);
  expect(errors).toEqual([]);

  // Much later it may be restarted again.
  vi.advanceTimersByTime(31_000);
  hls.emit(Events.ERROR, decoderError());
  expect(hls.recoveries).toBe(2);
  expect(errors).toEqual([]);
  expect(reportVideoError).not.toHaveBeenCalled();

  vi.advanceTimersByTime(29_000);
  hls.emit(Events.ERROR, decoderError());
  expect(hls.recoveries).toBe(2);
  expect(errors).toEqual([{ kind: "media" }]);

  // The next stream gets a try of its own.
  engine.load(SOURCE);
  latestHls().emit(Events.ERROR, decoderError());
  expect(latestHls().recoveries).toBe(1);
  expect(errors).toHaveLength(1);
});

test.each([
  ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR,
  ErrorDetails.AUDIO_TRACK_LOAD_ERROR,
  ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR,
])("%s is a media error at once: a restart would not change it", (details) => {
  const { errors, hls } = playing();
  hls.emit(Events.ERROR, hlsError(ErrorTypes.MEDIA_ERROR, { details }));
  expect(hls.recoveries).toBe(0);
  expect(errors).toEqual([{ kind: "media" }]);
});

test("a browser that cannot play the stream at all is a media error", () => {
  FakeHls.supported = false;
  const { engine, errors } = start();
  engine.load(SOURCE);
  expect(errors).toEqual([{ kind: "media" }]);
  expect(FakeHls.made).toHaveLength(0);
  expect(engine.state.get().playback).toBe("idle");
});

test("a stream that says it is over has ended", () => {
  const { engine, errors, hls } = playing();
  tell(engine.video, "ended");
  expect(errors).toEqual([{ kind: "ended" }]);
  expect(hls.destroyed).toBe(true);
});

test("a listener that stopped listening hears nothing", () => {
  const { engine, hls } = playing();
  const listener = vi.fn();
  engine.onError(listener)();
  hls.emit(Events.ERROR, hlsError(ErrorTypes.NETWORK_ERROR));
  expect(listener).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// The clock and sync
// ---------------------------------------------------------------------------

test("the picture starts the server's target delay behind the newest part of the stream", () => {
  const { engine, hls } = playing();
  expect(hls.config.liveSyncDuration).toBe(8);
  // And no more after the picture has waited.
  expect(hls.config.liveSyncOnStallIncrease).toBe(0);

  // The same target again changes nothing, and a new one reaches hls.js.
  engine.setClock({
    serverTime: SOURCE.serverTime + 10_000,
    targetDelayMs: 8000,
  });
  expect(hls.targetLatency).toBeNull();
  engine.setClock({
    serverTime: SOURCE.serverTime + 20_000,
    targetDelayMs: 6000,
  });
  expect(hls.targetLatency).toBe(6);
});

test("sync is asked each time the video reports its position, with the server's clock", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  // Nothing to compare until the stream says what moment is on screen.
  tell(engine.video, "timeupdate");
  expect(sync).not.toHaveBeenCalled();
  expect(engine.delayMs()).toBeNull();

  vi.advanceTimersByTime(3000);
  hls.playingDate = new Date(SOURCE.serverTime - 6000);
  hls.mainForwardBufferInfo = { len: 4.5 };
  engine.video.currentTime = 40;
  setVideo(engine.video, { reachesTo: 45.25 });
  tell(engine.video, "timeupdate");
  expect(sync).toHaveBeenLastCalledWith({
    serverNow: SOURCE.serverTime + 3000,
    targetDelayMs: 8000,
    playingAt: SOURCE.serverTime - 6000,
    bufferedAheadMs: 4500,
    reachableAheadMs: 5250,
    standingStill: false,
    starting: false,
    playbackRate: 1,
    speedCost: UNTIMED,
    jumpCost: UNTIMED_JUMP,
  });
  expect(engine.delayMs()).toBe(9000);

  // A heartbeat's answer moves the clock.
  engine.setClock({
    serverTime: SOURCE.serverTime + 3200,
    targetDelayMs: 8000,
  });
  vi.advanceTimersByTime(1000);
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].serverNow).toBe(
    SOURCE.serverTime + 4200,
  );
});

test("sync is told when the picture stands still, and that it cannot be moved before the stream is listed", () => {
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 9000);
  const asked = () => vi.mocked(sync).mock.lastCall?.[0];

  // Waiting for more of the stream.
  setVideo(engine.video, { readyState: 2 });
  tell(engine.video, "timeupdate");
  expect(asked()).toMatchObject({ standingStill: true, reachableAheadMs: 0 });
  // Being moved.
  setVideo(engine.video, { seeking: true });
  tell(engine.video, "timeupdate");
  expect(asked()?.standingStill).toBe(true);
  // Playing.
  setVideo(engine.video, {});
  tell(engine.video, "timeupdate");
  expect(asked()?.standingStill).toBe(false);
});

test.each<[string, (started: Playing) => void]>([
  // hls.js moving a picture left behind its playlist, for one.
  ["the picture is moved", ({ engine }) => tell(engine.video, "seeking")],
  ["the page is back in sight", () => tell(document, "visibilitychange")],
  [
    "the playlist reaches further",
    ({ hls }) => hls.emit(Events.LEVEL_UPDATED, {}),
  ],
])(
  "sync is asked as soon as %s, when the picture reports nothing",
  (_when, then) => {
    const started = playing();
    const { engine, hls } = started;
    hls.playingDate = new Date(SOURCE.serverTime - 9900);
    hls.mainForwardBufferInfo = { len: 0 };
    engine.video.currentTime = 40;
    setVideo(engine.video, { readyState: 2, reachesTo: 47 });
    vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: 1900 });

    then(started);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sync).mock.lastCall?.[0]).toMatchObject({
      bufferedAheadMs: 0,
      reachableAheadMs: 7000,
      standingStill: true,
    });
    expect(engine.video.currentTime).toBe(41.9);
  },
);

test("a change of speed made while the picture stands still is not timed", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  const at = SOURCE.serverTime - 8300;
  hls.playingDate = new Date(at);
  setVideo(engine.video, { readyState: 2 });
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  hls.emit(Events.LEVEL_UPDATED, {});

  // It moves again 400 ms on, and has lost those to the wait, not the change.
  vi.advanceTimersByTime(400);
  setVideo(engine.video, {});
  vi.advanceTimersByTime(600);
  hls.playingDate = new Date(at + 630);
  tell(engine.video, "timeupdate");
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].speedCost).toEqual(UNTIMED);
});

/** As a browser says the page is out of sight, or back. */
function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    value: hidden,
    configurable: true,
  });
}

test("sync is told the picture starts as well, from a pause until it plays", () => {
  // Safari pauses a muted picture on a page out of sight, and the engine
  // starts it again as the page comes back, before it has played.
  vi.useFakeTimers();
  const { engine, hls } = playing();
  vi.advanceTimersByTime(5000);
  setVideo(engine.video, {});
  hls.playingDate = new Date(SOURCE.serverTime - 53_000);
  const asked = () => vi.mocked(sync).mock.lastCall?.[0];
  try {
    setHidden(true);
    setPaused(engine.video, true);
    tell(engine.video, "pause");
    tell(engine.video, "timeupdate");
    // Waiting for its start, it is not starting yet.
    expect(asked()?.starting).toBe(false);

    play.mockImplementationOnce(() => {
      setPaused(engine.video, false);
      return Promise.resolve();
    });
    setHidden(false);
    tell(document, "visibilitychange");
    expect(play).toHaveBeenCalledTimes(2);
    expect(asked()?.starting).toBe(true);

    tell(engine.video, "playing");
    tell(engine.video, "timeupdate");
    expect(asked()?.starting).toBe(false);
  } finally {
    setHidden(false);
  }
});

test("a change of speed made as the picture starts is not timed", () => {
  // The start holds the picture as well.
  vi.useFakeTimers();
  const { engine, hls } = playing();
  setVideo(engine.video, {});
  setPaused(engine.video, false);
  const at = SOURCE.serverTime - 8300;
  hls.playingDate = new Date(at);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");

  tell(engine.video, "playing");
  vi.advanceTimersByTime(1000);
  hls.playingDate = new Date(at + 1050 - 400);
  tell(engine.video, "timeupdate");
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].speedCost).toEqual(UNTIMED);
});

test("a picture sync moved as it stood still is left to wait where it was put", () => {
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 9900);
  hls.mainForwardBufferInfo = { len: 0 };
  setVideo(engine.video, { readyState: 2, reachesTo: 47 });
  const asked = () => vi.mocked(sync).mock.lastCall?.[0];
  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1, jumpMs: 1900 });
  hls.emit(Events.LEVEL_UPDATED, {});
  expect(asked()?.standingStill).toBe(true);

  // Waiting there, it is no longer standing still for sync: the next
  // playlist does not move it on from what is loading for it.
  hls.emit(Events.LEVEL_UPDATED, {});
  tell(engine.video, "seeking");
  expect(asked()?.standingStill).toBe(false);

  // Until it has been seen moving, and stopped again.
  setVideo(engine.video, {});
  tell(engine.video, "timeupdate");
  setVideo(engine.video, { readyState: 2 });
  hls.emit(Events.LEVEL_UPDATED, {});
  expect(asked()?.standingStill).toBe(true);
});

test("a heartbeat's timing takes the answer's time on the way out of the clock", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime);
  /** An answer that took `tripMs` to come back, saying `serverTime`. */
  const answer = (serverTime: number, tripMs: number) => {
    const sentAt = Date.now();
    vi.advanceTimersByTime(tripMs);
    engine.setClock(
      { serverTime, targetDelayMs: 8000 },
      { sentAt, receivedAt: Date.now() },
    );
  };

  // The server read its clock half way through the trip.
  answer(SOURCE.serverTime + 5000, 200);
  expect(engine.delayMs()).toBe(5100);

  // A slower answer says less, and one with no timing says least: neither
  // moves the clock.
  answer(SOURCE.serverTime + 99_000, 1000);
  expect(engine.delayMs()).toBe(6100);
  engine.setClock({
    serverTime: SOURCE.serverTime + 99_000,
    targetDelayMs: 8000,
  });
  expect(engine.delayMs()).toBe(6100);

  // A quicker one does.
  answer(SOURCE.serverTime + 7000, 100);
  expect(engine.delayMs()).toBe(7050);

  // The two clocks drift, so after a minute even a slow answer is better.
  vi.advanceTimersByTime(61_000);
  answer(SOURCE.serverTime + 100_000, 1000);
  expect(engine.delayMs()).toBe(100_500);
});

test("the engine does to the picture what sync answers", () => {
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 12_000);
  const answer = (step: SyncStep) => {
    vi.mocked(sync).mockReturnValue(step);
    tell(engine.video, "timeupdate");
  };

  answer({ playbackRate: 1.05, jumpMs: null });
  expect(engine.video.playbackRate).toBe(1.05);
  expect(engine.video.currentTime).toBe(0);

  engine.video.currentTime = 20;
  answer({ playbackRate: 1, jumpMs: 3500 });
  expect(engine.video.playbackRate).toBe(1);
  expect(engine.video.currentTime).toBe(23.5);

  answer({ playbackRate: 1, jumpMs: -1500 });
  expect(engine.video.currentTime).toBe(22);
});

test("a speed Safari gives back as a 32-bit number is not set again", () => {
  // Issue 398: Safari gives 0.9 back as 0.8999999761581421. Setting 0.9
  // again would be one more change of speed, to time and to stutter at.
  const { engine, hls } = playing();
  setVideo(engine.video, {});
  hls.playingDate = new Date(SOURCE.serverTime - 4000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 0.9, jumpMs: null });
  tell(engine.video, "timeupdate");
  expect(engine.video.playbackRate).toBe(0.9);

  const set = vi.fn();
  Object.defineProperty(engine.video, "playbackRate", {
    get: () => Math.fround(0.9),
    set,
    configurable: true,
  });
  tell(engine.video, "timeupdate");
  expect(set).not.toHaveBeenCalled();
  // The next report still finds the change timed from where it was made.
  const timing = vi.mocked(sync).mock.lastCall?.[0].speedCost.timing;
  expect(timing).toMatchObject({ playbackRate: 0.9 });
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].speedCost.timing).toBe(timing);
});

/**
 * Sync hurries the picture, which then loses 200 ms to the change of speed.
 * `meanwhile` happens half way through the second the change is timed over.
 * Answers what sync is told a change costs once that second is up.
 */
function costOfAChange(meanwhile: (started: Playing) => void = () => {}) {
  vi.useFakeTimers();
  const started = playing();
  setVideo(started.engine.video, {});
  const at = SOURCE.serverTime - 8300;
  started.hls.playingDate = new Date(at);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(started.engine.video, "timeupdate");

  vi.advanceTimersByTime(500);
  meanwhile(started);
  vi.advanceTimersByTime(500);
  started.hls.playingDate = new Date(at + 1050 - 200);
  // The first report closes the timing, and the next one carries it.
  tell(started.engine.video, "timeupdate");
  tell(started.engine.video, "timeupdate");
  const told = vi.mocked(sync).mock.lastCall?.[0].speedCost;
  return { ...started, told };
}

test("sync is told what a change of speed cost the picture", () => {
  const { engine, hls, told } = costOfAChange();
  expect(told).toEqual({ ...UNTIMED, awayMs: 200 });

  // The browser is the same one for the next stream.
  engine.load(SOURCE);
  latestHls().playingDate = hls.playingDate;
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].speedCost.awayMs).toBe(200);
});

test.each<[string, (started: Playing) => void]>([
  ["waited for the stream", ({ engine }) => tell(engine.video, "waiting")],
  ["was paused", ({ engine }) => tell(engine.video, "pause")],
  ["was moved", ({ engine }) => tell(engine.video, "seeking")],
  [
    "went into the phone's own player",
    ({ engine }) => present(engine.video, "fullscreen"),
  ],
  [
    // A heartbeat's answer puts the clock 140 ms on: not time the picture lost.
    "was measured by a clock read afresh",
    ({ engine }) =>
      engine.setClock({
        serverTime: SOURCE.serverTime + 500 + 140,
        targetDelayMs: SOURCE.targetDelayMs,
      }),
  ],
])(
  "what a picture lost while it %s is not put down to the change of speed",
  (_what, meanwhile) => {
    expect(costOfAChange(meanwhile).told).toEqual(UNTIMED);
  },
);

/**
 * A playing picture 1.9 s behind the target, which sync jumps there. One
 * `starting` has been started and not played yet.
 */
function jumping(starting = false) {
  vi.useFakeTimers();
  const started = playing();
  const { engine, hls } = started;
  setVideo(engine.video, {});
  setPaused(engine.video, false);
  if (!starting) tell(engine.video, "playing");
  const at = SOURCE.serverTime - 9900;
  hls.playingDate = new Date(at);
  hls.mainForwardBufferInfo = { len: 6 };
  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1, jumpMs: 1900 });
  tell(engine.video, "timeupdate");
  return { ...started, at };
}

/**
 * Sync jumps the picture 1.9 s on, where it stands still 600 ms before it
 * plays on. `meanwhile` happens while it stands there. Answers what sync is
 * told a jump costs once the picture has moved on for a while.
 */
function costOfAJump(
  meanwhile: (started: Playing) => void = () => {},
  starting = false,
) {
  const started = jumping(starting);
  const { engine, hls, at } = started;

  // Where it landed, standing still while it is moved there.
  hls.playingDate = new Date(at + 1900);
  setVideo(engine.video, { seeking: true });
  tell(engine.video, "seeking");
  vi.advanceTimersByTime(300);
  meanwhile(started);
  vi.advanceTimersByTime(300);
  setVideo(engine.video, {});
  vi.advanceTimersByTime(600);
  hls.playingDate = new Date(at + 1900 + 600);
  // The first report closes the timing, and the next one carries it.
  tell(engine.video, "timeupdate");
  tell(engine.video, "timeupdate");
  const told = vi.mocked(sync).mock.lastCall?.[0].jumpCost;
  return { ...started, told };
}

test("sync is told what a jump cost the picture", () => {
  const { engine, hls, told } = costOfAJump();
  expect(told).toEqual({ ...UNTIMED_JUMP, playingMs: 600 });

  // The browser is the same one for the next stream.
  engine.load(SOURCE);
  latestHls().playingDate = hls.playingDate;
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].jumpCost.playingMs).toBe(600);
});

test("a jump that started the picture as well is told apart", () => {
  const { told } = costOfAJump(() => {}, true);
  expect(told).toEqual({ ...UNTIMED_JUMP, startingMs: 600 });
});

test("sync is told of a jump being timed, so that it leaves the picture alone", () => {
  const { engine } = jumping();
  tell(engine.video, "seeking");
  expect(vi.mocked(sync).mock.lastCall?.[0].jumpCost.timing).toEqual({
    serverNow: SOURCE.serverTime,
    landedAt: SOURCE.serverTime - 8000,
    counts: true,
    starting: false,
  });
});

test("waiting for the stream where a jump landed is part of what it cost", () => {
  const { told } = costOfAJump(({ engine }) => tell(engine.video, "waiting"));
  expect(told).toEqual({ ...UNTIMED_JUMP, playingMs: 600 });
});

test.each<[string, (started: Playing) => void]>([
  ["was paused", ({ engine }) => tell(engine.video, "pause")],
  [
    "went into the phone's own player",
    ({ engine }) => present(engine.video, "fullscreen"),
  ],
])(
  "what a picture lost while it %s is not put down to the jump",
  (_what, meanwhile) => {
    expect(costOfAJump(meanwhile).told).toEqual(UNTIMED_JUMP);
  },
);

test("a heartbeat's answer does not give up the timing of a jump, or change it", () => {
  // The picture, which landed ahead, is left alone until it moves on, and
  // the jump is timed from the same moment on the new clock: here the first
  // careful reading finds the server's clock 250 ms further on.
  const { told } = costOfAJump(({ engine }) =>
    engine.setClock(
      {
        serverTime: SOURCE.serverTime + 300 + 250,
        targetDelayMs: SOURCE.targetDelayMs,
      },
      { sentAt: Date.now(), receivedAt: Date.now() },
    ),
  );
  expect(told).toEqual({ ...UNTIMED_JUMP, playingMs: 600 });
});

test("a jump made while the picture is paused is not timed", () => {
  // It waits for whoever starts it, not for the jump.
  const { engine } = playing();
  setVideo(engine.video, {});
  setPaused(engine.video, true);
  latestHls().playingDate = new Date(SOURCE.serverTime - 9900);
  latestHls().mainForwardBufferInfo = { len: 6 };
  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1, jumpMs: 1900 });
  tell(engine.video, "timeupdate");
  tell(engine.video, "seeking");
  // Sync is held all the same: the picture landed ahead to start on target.
  expect(vi.mocked(sync).mock.lastCall?.[0].jumpCost.timing).toMatchObject({
    counts: false,
  });
});

test("a new stream is not measured against a jump in the one before", () => {
  const { engine } = jumping();
  engine.load(SOURCE);
  latestHls().playingDate = new Date(SOURCE.serverTime - 8000 + 600);
  vi.advanceTimersByTime(1200);
  tell(engine.video, "timeupdate");
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].jumpCost).toEqual(UNTIMED_JUMP);
});

test("a new stream is not measured against the one before", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 8300);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");
  // Back at normal speed, which a new stream starts at too: the speed
  // alone does not tell the two apart.
  vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: null });
  tell(engine.video, "timeupdate");

  // Two seconds on, the new stream happens to show a moment that the old
  // one might have reached, a little late.
  engine.load(SOURCE);
  latestHls().playingDate = new Date(SOURCE.serverTime - 8300 + 1900);
  vi.advanceTimersByTime(2000);
  tell(engine.video, "timeupdate");
  tell(engine.video, "timeupdate");
  expect(vi.mocked(sync).mock.lastCall?.[0].speedCost).toEqual(UNTIMED);
});

test("a new stream starts at normal speed", () => {
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 12_000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");

  engine.load(SOURCE);
  expect(engine.video.playbackRate).toBe(1);
});

test("an unmute that follows a change of speed is the browser's, and is put back", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 12_000);
  /** What WebKit on Linux does to a muted video whose speed changes. */
  const browserUnmutes = () => {
    engine.video.muted = false;
    tell(engine.video, "volumechange");
  };

  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");
  browserUnmutes();
  expect(engine.video.muted).toBe(true);
  tell(engine.video, "volumechange");
  expect(engine.state.get().muted).toBe(true);

  // Back to normal speed is a change of speed too, and so is a new stream.
  vi.advanceTimersByTime(5000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: null });
  tell(engine.video, "timeupdate");
  browserUnmutes();
  expect(engine.video.muted).toBe(true);

  vi.advanceTimersByTime(5000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 0.9, jumpMs: null });
  tell(engine.video, "timeupdate");
  vi.advanceTimersByTime(5000);
  engine.load(SOURCE);
  browserUnmutes();
  expect(engine.video.muted).toBe(true);
  expect(engine.state.get().muted).toBe(true);
});

test("the viewer's own unmute stays, even straight after a change of speed", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 12_000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");

  engine.setMuted(false);
  tell(engine.video, "volumechange");
  expect(engine.video.muted).toBe(false);
  expect(engine.state.get().muted).toBe(false);

  // And the next change of speed leaves an unmuted picture unmuted.
  vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: null });
  tell(engine.video, "timeupdate");
  tell(engine.video, "volumechange");
  expect(engine.video.muted).toBe(false);
});

test("an unmute at any other time is the viewer's, made outside the page", () => {
  vi.useFakeTimers();
  const { engine, hls } = playing();
  hls.playingDate = new Date(SOURCE.serverTime - 12_000);
  vi.mocked(sync).mockReturnValue({ playbackRate: 1.05, jumpMs: null });
  tell(engine.video, "timeupdate");

  // Sync asks for the same speed again and again: that is no change.
  vi.advanceTimersByTime(5000);
  tell(engine.video, "timeupdate");
  engine.video.muted = false;
  tell(engine.video, "volumechange");
  expect(engine.video.muted).toBe(false);
  expect(engine.state.get().muted).toBe(false);

  // Muting again there is taken up too, and holds through a change of speed.
  engine.video.muted = true;
  tell(engine.video, "volumechange");
  vi.mocked(sync).mockReturnValue({ playbackRate: 1, jumpMs: null });
  tell(engine.video, "timeupdate");
  engine.video.muted = false;
  tell(engine.video, "volumechange");
  expect(engine.video.muted).toBe(true);
});

// ---------------------------------------------------------------------------
// Full screen and picture in picture
// ---------------------------------------------------------------------------

test("full screen takes the whole page", () => {
  const request = vi.fn(() => Promise.resolve());
  Object.defineProperty(document, "fullscreenEnabled", {
    value: true,
    configurable: true,
  });
  try {
    const { engine } = start();
    document.documentElement.requestFullscreen = request;
    engine.toggleFullScreen();
    expect(request).toHaveBeenCalledOnce();
    expect(engine.state.get().canFullScreen).toBe(true);
  } finally {
    Reflect.deleteProperty(document, "fullscreenEnabled");
    Reflect.deleteProperty(document.documentElement, "requestFullscreen");
  }
});

test("the state says when the picture is in picture in picture", () => {
  const { engine, changes } = start();
  Object.defineProperty(document, "pictureInPictureElement", {
    value: engine.video,
    configurable: true,
  });
  try {
    tell(engine.video, "enterpictureinpicture");
    expect(engine.state.get().pictureInPicture).toBe(true);
    expect(changes).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(document, "pictureInPictureElement");
  }
  tell(engine.video, "leavepictureinpicture");
  expect(engine.state.get().pictureInPicture).toBe(false);
});

// ---------------------------------------------------------------------------
// Destroying
// ---------------------------------------------------------------------------

test("destroy stops the stream and frees the video element", () => {
  const { engine, hls, tracks, changes, errors } = playing();
  document.body.append(engine.video);
  const cc1 = tracks.add(new FakeTextTrack("CC1"));
  engine.setCaptionTrack("cc1");
  changes.mockClear();

  engine.destroy();
  expect(hls.destroyed).toBe(true);
  expect(engine.video.isConnected).toBe(false);
  expect(engine.state.get().playback).toBe("idle");
  changes.mockClear();

  // Nothing the video, its tracks or the page reports is acted on again.
  setPaused(engine.video, true);
  for (const type of [
    "playing",
    "pause",
    "ended",
    "volumechange",
    "timeupdate",
  ]) {
    tell(engine.video, type);
  }
  tell(engine.video, "enterpictureinpicture");
  tell(document, "visibilitychange");
  tracks.setMode(cc1, "showing");
  cc1.show({ text: "TOO LATE", line: 15 });
  expect(cc1.mode).toBe("showing");
  expect(engine.captions.get().rows).toEqual([]);
  expect(changes).not.toHaveBeenCalled();
  expect(errors).toEqual([]);
  expect(play).toHaveBeenCalledOnce();

  // And it cannot be started again.
  engine.load(SOURCE);
  expect(FakeHls.made).toHaveLength(1);
  engine.destroy();
});
