import { watchResponses } from "@discord-tv/shared/fixtures";
import { ErrorDetails, ErrorTypes, Events } from "hls.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  createVideoEngine,
  type EngineState,
  type VideoEngine,
} from "./engine";
import type { VideoError } from "./errors";
import { sync } from "./sync";
import { FakeHls, fakeVideo, fire, row } from "./testing";

vi.mock("hls.js", async (importOriginal) =>
  (await import("./testing")).mockHls(importOriginal),
);
vi.mock("./sync", () => ({
  sync: vi.fn(() => ({ playbackRate: 1, jumpMs: null })),
}));

const homeServerUrl = "https://tv-home.example";
const passcode = "open sesame & more";
const source = watchResponses.joined;

/** Every engine a test made, so none outlives its test. */
let engines: VideoEngine[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  FakeHls.reset();
});

afterEach(() => {
  for (const engine of engines) engine.destroy();
  engines = [];
  vi.mocked(sync).mockClear();
  vi.useRealTimers();
});

/** An engine with a video attached, and the errors it has reported. */
function attached(options: { passcode?: string | null } = {}) {
  const engine = createVideoEngine({
    homeServerUrl,
    passcode: options.passcode === undefined ? passcode : options.passcode,
  });
  engines.push(engine);
  const errors: VideoError[] = [];
  engine.on("error", (error) => errors.push(error));
  const fake = fakeVideo();
  engine.attach(fake.video);
  return { engine, errors, ...fake };
}

/** The same, playing channel 7.1 with the server's clock equal to this one. */
function playing(options?: { passcode?: string | null }) {
  const all = attached(options);
  all.engine.load({ ...source, serverTime: Date.now() });
  FakeHls.latest.parsed({ name: "English", lang: "en" });
  fire(all.video, "playing");
  return { ...all, hls: FakeHls.latest };
}

test("starts muted, so the picture may start without a click", () => {
  const { engine, video, play } = attached();

  expect(video.muted).toBe(true);
  expect(video.playsInline).toBe(true);
  expect(engine.getState()).toMatchObject({ muted: true, playback: "idle" });

  engine.load(source);
  expect(play).toHaveBeenCalledOnce();
  expect(engine.getState().playback).toBe("loading");

  fire(video, "playing");
  expect(engine.getState().playback).toBe("playing");
});

test("exposes mute and volume", () => {
  const { engine, video } = playing();

  engine.setMuted(false);
  expect(video.muted).toBe(false);
  expect(engine.getState().muted).toBe(false);

  engine.setVolume(0.4);
  expect(video.volume).toBe(0.4);
  expect(engine.getState().volume).toBe(0.4);

  engine.setVolume(7);
  expect(video.volume).toBe(1);
});

test("follows a volume the viewer set some other way", () => {
  const { engine, video } = playing();

  video.muted = false;
  video.volume = 0.25;
  fire(video, "volumechange");

  expect(engine.getState()).toMatchObject({ muted: false, volume: 0.25 });
});

test("says when the browser will not start the picture without a click", async () => {
  const { engine, video, play } = attached();
  play.mockRejectedValueOnce(new DOMException("No", "NotAllowedError"));

  engine.load(source);
  await vi.advanceTimersByTimeAsync(0);
  expect(engine.getState().playback).toBe("blocked");

  engine.play();
  fire(video, "playing");
  expect(engine.getState().playback).toBe("playing");
});

test("plays the playlist the home server named", () => {
  const { video, hls } = playing();

  expect(hls.loadSource).toHaveBeenCalledWith(
    "https://tv-home.example/hls/7.1/index.m3u8",
  );
  expect(hls.attachMedia).toHaveBeenCalledWith(video);
});

test("puts the passcode in the query of every playlist and segment request", () => {
  const { hls } = playing();
  const carried = "?passcode=open%20sesame%20%26%20more";

  for (const path of [
    "/hls/7.1/index.m3u8",
    "/hls/7.1/0/index.m3u8",
    "/hls/7.1/0/seg_00012.ts",
    "/hls/7.1/2/seg_00012.ts",
  ]) {
    expect(hls.opened(homeServerUrl + path)).toBe(
      homeServerUrl + path + carried,
    );
  }
});

test("sends the passcode to the home server only", () => {
  const { hls } = playing();

  expect(hls.opened("https://elsewhere.example/seg.ts")).toBe(
    "https://elsewhere.example/seg.ts",
  );
  expect(hls.opened("https://tv-home.example.evil.example/seg.ts")).toBe(
    "https://tv-home.example.evil.example/seg.ts",
  );
});

test("sends no passcode when the page has none", () => {
  const { hls } = playing({ passcode: null });

  expect(hls.opened(`${homeServerUrl}/hls/7.1/index.m3u8`)).toBe(
    `${homeServerUrl}/hls/7.1/index.m3u8`,
  );
});

test("tries again when a request gets no answer at all", () => {
  const { hls } = playing();
  const retry = hls.config.fragLoadPolicy?.default.errorRetry;
  const ask = (code: number, retryCount: number, wouldRetry = false) =>
    retry?.shouldRetry?.(
      retry,
      retryCount,
      false,
      { url: "", code },
      wouldRetry,
    );

  expect(retry?.maxNumRetry).toBeGreaterThan(0);
  expect(ask(0, 0)).toBe(true);
  expect(ask(0, retry?.maxNumRetry ?? 0)).toBe(false);
  // A refusal or a missing file is an answer.
  expect(ask(401, 0)).toBe(false);
  expect(ask(404, 0)).toBe(false);
  // What hls.js would retry anyway still is.
  expect(ask(503, 0, true)).toBe(true);
});

test("lists the audio tracks of the stream", () => {
  const { engine, hls } = playing();
  expect(engine.getState().tracks?.audio).toEqual([
    { id: "audio-1", label: "English", language: "en" },
  ]);

  hls.audioTracks = [
    { name: "English", lang: "en" },
    { name: "Spanish", lang: "es" },
    { name: "Descriptive audio" },
  ];
  hls.fire(Events.AUDIO_TRACKS_UPDATED);

  expect(engine.getState()).toMatchObject({
    audioTrack: "audio-1",
    tracks: {
      audio: [
        { id: "audio-1", label: "English", language: "en" },
        { id: "audio-2", label: "Spanish", language: "es" },
        { id: "audio-3", label: "Descriptive audio", language: null },
      ],
    },
  });
});

test("lists one audio track when the sound travels with the picture", () => {
  const { engine } = attached();
  engine.load(source);
  expect(engine.getState().tracks).toBeNull();

  FakeHls.latest.parsed();

  expect(engine.getState()).toMatchObject({
    audioTrack: "audio-1",
    tracks: {
      captions: [],
      audio: [{ id: "audio-1", label: "Audio", language: null }],
    },
  });
});

test("switches between audio tracks", () => {
  const { engine, hls } = playing();
  hls.parsed({ name: "English", lang: "en" }, { name: "Spanish", lang: "es" });

  engine.setAudioTrack("audio-2");
  expect(hls.audioTrack).toBe(1);
  // hls.js accepts the switch at once. The sound follows.
  hls.fire(Events.AUDIO_TRACK_SWITCHING);
  expect(engine.getState().audioTrack).toBe("audio-2");

  engine.setAudioTrack("audio-9");
  expect(hls.audioTrack).toBe(1);
});

test("lists a caption track once its first caption arrives", () => {
  const { engine, textTracks } = playing();
  expect(engine.getState().tracks?.captions).toEqual([]);

  // The second caption channel can be the first to speak.
  textTracks.add("CC3");
  textTracks.add("CC1");

  expect(engine.getState().tracks?.captions).toEqual([
    { id: "cc1", label: "CC1", language: null },
    { id: "cc3", label: "CC3", language: null },
  ]);
});

test("names caption tracks as a TV does, not by a guessed language", () => {
  const { hls } = playing();

  expect(hls.config).toMatchObject({
    captionsTextTrack1Label: "CC1",
    captionsTextTrack1LanguageCode: "",
    captionsTextTrack3Label: "CC3",
  });
});

test("turns a caption track on and off", () => {
  const { engine, textTracks } = playing();
  const cc1 = textTracks.add("CC1");
  cc1.show(row(15, "HELLO"));
  expect(engine.getState()).toMatchObject({
    captionTrack: null,
    captionLine: null,
  });

  engine.setCaptionTrack("cc1");
  expect(engine.getState()).toMatchObject({
    captionTrack: "cc1",
    captionLine: "HELLO",
  });

  engine.setCaptionTrack(null);
  expect(engine.getState()).toMatchObject({
    captionTrack: null,
    captionLine: null,
  });
});

test("keeps captions on across a change of channel", () => {
  const { engine, textTracks } = playing();
  textTracks.add("CC1");
  engine.setCaptionTrack("cc1");

  engine.load({ ...source, playlistPath: "/hls/9.1/index.m3u8" });
  textTracks.clear();
  expect(engine.getState()).toMatchObject({
    captionTrack: null,
    captionLine: null,
  });

  // The new channel's first caption arrives.
  textTracks.add("CC1").show(row(15, "ON THE NEW CHANNEL"));
  expect(engine.getState()).toMatchObject({
    captionTrack: "cc1",
    captionLine: "ON THE NEW CHANNEL",
  });
});

test("a refused passcode is a private error, at once", () => {
  const { engine, errors, hls } = playing();

  hls.fail({
    type: ErrorTypes.NETWORK_ERROR,
    details: ErrorDetails.FRAG_LOAD_ERROR,
    fatal: false,
    response: { url: "", code: 401 },
  });

  expect(errors).toEqual([{ kind: "private" }]);
  expect(hls.destroy).toHaveBeenCalledOnce();
  expect(engine.getState()).toMatchObject({ playback: "idle", tracks: null });
});

test("a server that cannot be reached is an offline error", () => {
  const { errors, hls } = playing();

  hls.fail({
    type: ErrorTypes.NETWORK_ERROR,
    details: ErrorDetails.LEVEL_LOAD_ERROR,
    fatal: false,
    response: { url: "", code: 0 },
  });
  expect(errors).toEqual([]);

  hls.fail({
    type: ErrorTypes.NETWORK_ERROR,
    details: ErrorDetails.LEVEL_LOAD_ERROR,
    fatal: true,
    response: { url: "", code: 0 },
  });
  expect(errors).toEqual([{ kind: "offline" }]);
});

test("a channel that is no longer on is an ended error", () => {
  const { errors, hls } = playing();

  hls.fail({
    type: ErrorTypes.NETWORK_ERROR,
    details: ErrorDetails.LEVEL_LOAD_ERROR,
    fatal: true,
    response: { url: "", code: 404 },
  });

  expect(errors).toEqual([{ kind: "ended" }]);
});

test("a playlist that ends is an ended error", () => {
  const { engine, errors, video } = playing();

  fire(video, "ended");

  expect(errors).toEqual([{ kind: "ended" }]);
  expect(engine.getState().playback).toBe("idle");
});

test("a picture that cannot be decoded is a media error, after one try at recovering", () => {
  const { errors, hls } = playing();
  const broken = {
    type: ErrorTypes.MEDIA_ERROR,
    details: ErrorDetails.BUFFER_APPEND_ERROR,
    fatal: true,
  };

  hls.fail(broken);
  expect(hls.recoverMediaError).toHaveBeenCalledOnce();
  expect(errors).toEqual([]);

  hls.fail(broken);
  expect(errors).toEqual([{ kind: "media" }]);
});

test("a browser that cannot play the stream is a media error", () => {
  const { engine, errors } = attached();
  FakeHls.supported = false;

  engine.load(source);

  expect(errors).toEqual([{ kind: "media" }]);
  expect(FakeHls.made).toEqual([]);
});

test("loads nothing more after an error until asked", () => {
  const { engine, hls, video } = playing();
  hls.fail({
    type: ErrorTypes.NETWORK_ERROR,
    fatal: true,
    response: { url: "", code: 404 },
  });

  // The video element coming back must not restart what ended.
  engine.attach(null);
  engine.attach(video);
  expect(FakeHls.made).toHaveLength(1);

  engine.load(source);
  expect(FakeHls.made).toHaveLength(2);
});

test("starts the picture at the target delay behind the server's clock", () => {
  const { engine } = attached();
  // The server's clock is 5 seconds ahead of this browser's.
  engine.load({ ...source, serverTime: Date.now() + 5_000 });
  const hls = FakeHls.latest;
  expect(hls.config.liveSyncDuration).toBeUndefined();

  // The playlist was read 400 ms ago and ends 1.5 seconds behind the
  // server's clock. 8 seconds behind that clock is 6.5 before the end,
  // and hls.js counts from where the end is by now.
  hls.levelUpdated(Date.now() + 5_000 - 1_500, 400);
  expect(hls.targetLatency).toBeCloseTo(6.9);

  // Only the start is placed. Later playlists leave it be.
  hls.levelUpdated(Date.now() + 5_000 + 2_000);
  expect(hls.targetLatency).toBeCloseTo(6.9);
});

test("places the start again for the next stream", () => {
  const { engine, hls } = playing();
  hls.levelUpdated(Date.now() - 1_000);

  engine.load({ ...source, serverTime: Date.now() });
  FakeHls.latest.levelUpdated(Date.now() - 2_000);

  expect(FakeHls.latest.targetLatency).toBeCloseTo(6);
});

test("leaves the start to hls.js when the playlist has no timestamps or has ended", () => {
  const { hls } = playing();

  hls.levelUpdated(null);
  hls.levelUpdated(Date.now(), 0, false);

  expect(hls.targetLatency).toBeNull();
});

test("calls sync with the server's clock and applies what it answers", () => {
  const { engine, video, hls } = playing();
  // A heartbeat sent 100 ms ago, answered now, by a server 5 seconds ahead.
  engine.setClock(
    { serverTime: Date.now() + 5_000 - 50, targetDelayMs: 6_000 },
    { sentAt: Date.now() - 100, receivedAt: Date.now() },
  );
  video.currentTime = 110;
  // 6.4 seconds behind the server's clock is 1.4 behind this browser's.
  hls.behindMs = 1_400;
  expect(engine.delayMs()).toBe(6_400);

  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1.05, jumpMs: -2_000 });
  vi.advanceTimersByTime(500);

  expect(sync).toHaveBeenLastCalledWith({
    serverNow: Date.now() + 5_000,
    playingAt: Date.now() + 5_000 - 6_400,
    targetDelayMs: 6_000,
    playbackRate: 1,
    bufferedAheadMs: 490_000,
  });
  expect(video.playbackRate).toBe(1.05);
  expect(video.currentTime).toBe(108);

  // The stub's own answer puts the speed back.
  vi.advanceTimersByTime(500);
  expect(video.playbackRate).toBe(1);
  expect(video.currentTime).toBe(108);
});

test("keeps a jump inside the playlist", () => {
  const { video, hls } = playing();
  hls.behindMs = 8_000;
  video.currentTime = 110;

  // The playlist runs from 100 to 120 in 2 second segments.
  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1, jumpMs: 60_000 });
  vi.advanceTimersByTime(500);
  expect(video.currentTime).toBe(118);

  vi.mocked(sync).mockReturnValueOnce({ playbackRate: 1, jumpMs: -60_000 });
  vi.advanceTimersByTime(500);
  expect(video.currentTime).toBe(100);
});

test("does not correct a picture that is not playing", () => {
  const { video, hls } = playing();
  hls.behindMs = 8_000;
  vi.advanceTimersByTime(500);
  expect(sync).toHaveBeenCalledOnce();

  fire(video, "waiting");
  vi.advanceTimersByTime(5_000);

  expect(sync).toHaveBeenCalledOnce();
});

test("says when the picture stops to wait for more", () => {
  const { engine, video } = playing();

  fire(video, "waiting");
  expect(engine.getState().playback).toBe("stalled");

  fire(video, "playing");
  expect(engine.getState().playback).toBe("playing");
});

test("starts the picture again when something pauses it", () => {
  const { engine, video, play } = playing();
  play.mockClear();

  fire(video, "pause");

  expect(play).toHaveBeenCalledOnce();
  expect(engine.getState().playback).toBe("playing");
});

/** Puts the video in picture in picture, or takes it out. */
function pictureInPicture(video: HTMLVideoElement, on: boolean) {
  Object.defineProperty(document, "pictureInPictureElement", {
    value: on ? video : null,
    configurable: true,
  });
  fire(video, on ? "enterpictureinpicture" : "leavepictureinpicture");
}

test("in picture in picture the browser draws the caption and the viewer may pause", () => {
  const { engine, video, play, textTracks } = playing();
  const cc1 = textTracks.add("CC1");
  engine.setCaptionTrack("cc1");
  cc1.show(row(15, "HELLO"));
  play.mockClear();

  pictureInPicture(video, true);
  expect(engine.getState()).toMatchObject({
    pictureInPicture: true,
    captionTrack: "cc1",
    captionLine: null,
  });
  expect(cc1.mode).toBe("showing");

  // The little window has a pause button of its own.
  Object.defineProperty(video, "paused", { value: true, configurable: true });
  fire(video, "pause");
  expect(engine.getState().playback).toBe("paused");
  expect(play).not.toHaveBeenCalled();

  // Back on the page nothing can start it again, so the engine does.
  pictureInPicture(video, false);
  expect(play).toHaveBeenCalledOnce();
  expect(cc1.mode).toBe("hidden");
  expect(engine.getState()).toMatchObject({
    pictureInPicture: false,
    captionLine: "HELLO",
  });
  Reflect.deleteProperty(document, "pictureInPictureElement");
});

test("carries on in another video element", () => {
  const { engine, video, textTracks } = playing();
  engine.setMuted(false);
  engine.setVolume(0.6);
  engine.setCaptionTrack("cc1");
  const first = FakeHls.latest;

  // The page takes the picture away and puts a new one back.
  engine.attach(null);
  expect(first.destroy).toHaveBeenCalledOnce();
  expect(engine.getState().playback).toBe("idle");
  const next = fakeVideo();
  engine.attach(next.video);

  expect(FakeHls.made).toHaveLength(2);
  expect(FakeHls.latest.attachMedia).toHaveBeenCalledWith(next.video);
  expect(next.video.muted).toBe(false);
  expect(next.video.volume).toBe(0.6);
  FakeHls.latest.parsed();
  next.textTracks.add("CC1");
  expect(engine.getState().captionTrack).toBe("cc1");

  // The old element is let go of.
  fire(video, "ended");
  textTracks.add("CC2");
  expect(engine.getState().tracks?.captions).toHaveLength(1);
});

test("stop ends the stream and keeps the video for the next one", () => {
  const { engine, hls } = playing();

  engine.stop();
  expect(hls.destroy).toHaveBeenCalledOnce();
  expect(engine.getState()).toMatchObject({ playback: "idle", tracks: null });

  engine.load(source);
  expect(FakeHls.made).toHaveLength(2);
});

test("destroying it stops every request and frees the video element", () => {
  const { engine, errors, video, play, textTracks, hls } = playing();
  const states: EngineState[] = [];
  hls.behindMs = 8_000;
  vi.advanceTimersByTime(500);

  engine.destroy();
  engine.on("change", (state) => states.push(state));
  play.mockClear();
  vi.mocked(sync).mockClear();

  // hls.js is what makes the requests and holds the video.
  expect(hls.destroy).toHaveBeenCalledOnce();
  expect(engine.getState().playback).toBe("idle");

  // Nothing the video does reaches the engine any more.
  fire(video, "playing");
  fire(video, "pause");
  fire(video, "ended");
  textTracks.add("CC1");
  vi.advanceTimersByTime(5_000);
  expect(states).toEqual([]);
  expect(errors).toEqual([]);
  expect(play).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
});

test("tells listeners about every change, and stops when asked", () => {
  const { engine } = attached();
  const states: EngineState[] = [];
  const stop = engine.on("change", (state) => states.push(state));

  engine.setVolume(0.5);
  engine.setVolume(0.5);
  expect(states).toEqual([engine.getState()]);

  stop();
  engine.setVolume(0.2);
  expect(states).toHaveLength(1);
});
