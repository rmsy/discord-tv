import {
  withPasscodeQuery,
  type StreamTracks,
  type Timestamp,
  type WatchResponse,
} from "@discord-tv/shared";
import Hls, {
  type ErrorData,
  type LevelDetails,
  type LoadPolicy,
  type RetryConfig,
} from "hls.js";
import { captionTrackNames, watchCaptions, type Captions } from "./captions";
import { videoErrorFrom, type VideoError } from "./errors";
import { watchScreenModes, type ScreenModes } from "./screenModes";
import { sync } from "./sync";

export interface VideoEngineOptions {
  /** `homeServerUrl` from the site's `/config`. */
  homeServerUrl: string;
  /**
   * From the link or the browser. It goes in the query of every playlist and
   * segment request, as the contract defines for HLS (D16).
   */
  passcode: string | null;
  /**
   * What goes full screen with the picture, so the controls and the caption
   * the page draws over it come too. The whole page unless given. An iPhone
   * can only make the video itself full screen, whatever this says.
   */
  container?: () => Element | null;
}

/** Where a channel's stream is and the clock to hold it to: a watch answer. */
export type StreamSource = Pick<
  WatchResponse,
  "playlistPath" | "serverTime" | "targetDelayMs"
>;

/** The server's clock, as a watch or heartbeat answer carries it. */
export type ClockReading = Pick<WatchResponse, "serverTime" | "targetDelayMs">;

/**
 * When the answer carrying a clock reading was heard, on this browser's
 * clock. The server read its clock between `sentAt` and `receivedAt`. A
 * watch answer is written long after it was asked for, so it has no `sentAt`.
 */
export interface Heard {
  sentAt?: Timestamp;
  receivedAt: Timestamp;
}

export type Playback =
  /** Nothing is loaded. */
  | "idle"
  /** A stream is loading and has not shown a picture yet. */
  | "loading"
  | "playing"
  /** The picture stopped to wait for more of the stream. */
  | "stalled"
  /** The viewer paused it from picture in picture or the iPhone's full screen. */
  | "paused"
  /** The browser will not start it without a click or tap: call `play()` from one. */
  | "blocked";

/** Everything the page draws from. A new object whenever anything changes. */
export interface EngineState {
  playback: Playback;
  muted: boolean;
  /** From 0 to 1. */
  volume: number;
  /**
   * What the stream carries, or null until it is known. The caption tracks
   * can grow a second or two into a channel: a track appears with its first
   * caption.
   */
  tracks: StreamTracks | null;
  /** The caption track in use. Null when captions are off or the stream has none. */
  captionTrack: string | null;
  audioTrack: string | null;
  /** The caption to draw over the picture now. */
  captionLine: string | null;
  pictureInPicture: boolean;
  fullScreen: boolean;
  canPictureInPicture: boolean;
  canFullScreen: boolean;
}

export interface EngineEvents {
  change: EngineState;
  /** The picture stopped and will not come back by itself. Nothing is loaded any more. */
  error: VideoError;
}

/**
 * Plays the home server's HLS in a video element, through hls.js. It never
 * shows anything itself: the page draws from `getState()` and the events.
 *
 * It holds what the viewer chose (the stream, mute, volume, captions) apart
 * from the video element, so the element can come and go under it: the
 * picture carries on in whichever element is attached.
 */
export interface VideoEngine {
  /** Gives the engine its video element, or takes it away. Fits a React `ref`. */
  attach: (video: HTMLVideoElement | null) => void;
  /** Plays a channel's stream, in place of whatever was playing. */
  load(source: StreamSource, heard?: Heard): void;
  /** Stops playing and stops every request. */
  stop(): void;
  /** The server's clock from a heartbeat answer, for holding the delay behind live (T5). */
  setClock(reading: ClockReading, heard?: Heard): void;
  /** Starts a picture the browser blocked. Call it from a click or tap. */
  play(): void;
  /** Browsers allow sound only from a click or tap, so unmute from one. */
  setMuted(muted: boolean): void;
  /** From 0 to 1. An iPhone ignores it: its volume is the buttons on its side. */
  setVolume(volume: number): void;
  /**
   * Shows a caption track, or none. The choice outlives the channel: the
   * track comes on as soon as a stream carries it.
   */
  setCaptionTrack(id: string | null): void;
  /** The new track is heard about a third of a second later, and the picture does not stop. */
  setAudioTrack(id: string): void;
  setPictureInPicture(on: boolean): Promise<void>;
  setFullScreen(on: boolean): Promise<void>;
  /** The same object until something changes, so it can back a React store. */
  getState: () => EngineState;
  /** How far behind the server's clock the picture is now. Null until it can be told. */
  delayMs(): number | null;
  /** Listens for an event. Returns what stops listening. */
  on<E extends keyof EngineEvents>(
    event: E,
    listener: (payload: EngineEvents[E]) => void,
  ): () => void;
  /** Stops all requests, frees the video element and drops every listener. */
  destroy(): void;
}

/** How often the delay behind live is measured and handed to `sync`. */
const SYNC_INTERVAL_MS = 500;
/** A second media error this soon after a recovery means recovery does not help. */
const MEDIA_RECOVERY_WINDOW_MS = 5_000;

/**
 * hls.js gives up on a request that gets no answer at all, unless the
 * browser says it is offline. One lost request should not end the picture,
 * so those are retried as often as an error answer would be.
 */
const retryUnanswered: NonNullable<RetryConfig["shouldRetry"]> = (
  retry,
  retryCount,
  _isTimeout,
  response,
  wouldRetry,
) =>
  wouldRetry ||
  (response?.code === 0 && retryCount < (retry?.maxNumRetry ?? 0));

function withRetries(policy: LoadPolicy): LoadPolicy {
  const { errorRetry } = policy.default;
  return {
    default: {
      ...policy.default,
      errorRetry: errorRetry && { ...errorRetry, shouldRetry: retryUnanswered },
    },
  };
}

export function createVideoEngine({
  homeServerUrl,
  passcode,
  container,
}: VideoEngineOptions): VideoEngine {
  const listeners: {
    [E in keyof EngineEvents]: Set<(payload: EngineEvents[E]) => void>;
  } = { change: new Set(), error: new Set() };

  // What the viewer chose. It outlives the video element and the stream.
  let source: StreamSource | null = null;
  let wantedCaptions: string | null = null;
  /** The server's clock minus this browser's, and where to hold playback. */
  let clock: { offsetMs: number; targetDelayMs: number } | null = null;

  // What is attached and playing.
  let video: HTMLVideoElement | null = null;
  let attached: AbortController | null = null;
  let captions: Captions | null = null;
  let screen: ScreenModes | null = null;
  let hls: Hls | null = null;
  let syncTimer: ReturnType<typeof setInterval> | undefined;
  let lastMediaRecovery = -Infinity;

  let state: EngineState = {
    playback: "idle",
    muted: true,
    volume: 1,
    tracks: null,
    audioTrack: null,
    captionTrack: null,
    captionLine: null,
    pictureInPicture: false,
    fullScreen: false,
    canPictureInPicture: false,
    canFullScreen: false,
  };

  function emit<E extends keyof EngineEvents>(
    event: E,
    payload: EngineEvents[E],
  ) {
    for (const listener of [...listeners[event]]) listener(payload);
  }

  function update(changes: Partial<EngineState>) {
    const next = { ...state, ...changes };
    const keys = Object.keys(next) as (keyof EngineState)[];
    if (keys.every((key) => Object.is(next[key], state[key]))) return;
    state = next;
    emit("change", state);
  }

  /** The audio tracks of the stream, once hls.js has read its playlist. */
  function audioTracks(): StreamTracks["audio"] | null {
    if (!hls || hls.levels.length === 0) return null;
    const named = hls.audioTracks.map((track, index) => ({
      id: `audio-${index + 1}`,
      label: track.name || "Audio",
      language: track.lang || null,
    }));
    // A stream whose sound travels with its picture lists no audio tracks.
    return named.length > 0
      ? named
      : [{ id: "audio-1", label: "Audio", language: null }];
  }

  /** Reads everything the state mirrors from hls.js and the video element. */
  function refresh() {
    const audio = audioTracks();
    const captionTracks = captions?.tracks() ?? [];
    const sameTracks =
      state.tracks !== null &&
      JSON.stringify(state.tracks) ===
        JSON.stringify({ captions: captionTracks, audio });
    update({
      tracks: sameTracks
        ? state.tracks
        : audio && { captions: captionTracks, audio },
      audioTrack: audio && `audio-${Math.max(hls?.audioTrack ?? 0, 0) + 1}`,
      captionTrack: captions?.current() ?? null,
      captionLine: captions?.line() ?? null,
      pictureInPicture: screen?.pictureInPicture() ?? false,
      fullScreen: screen?.fullScreen() ?? false,
      canPictureInPicture: screen?.canPictureInPicture() ?? false,
      canFullScreen: screen?.canFullScreen() ?? false,
    });
  }

  function play() {
    if (!video || !hls) return;
    // Rejected with AbortError when the stream changes under it, which is no
    // one's concern. NotAllowedError is the browser wanting a click or tap.
    video.play().catch((error: unknown) => {
      if (
        hls &&
        (error as Partial<DOMException> | null)?.name === "NotAllowedError"
      ) {
        update({ playback: "blocked" });
      }
    });
  }

  function unload() {
    clearInterval(syncTimer);
    syncTimer = undefined;
    hls?.destroy();
    hls = null;
    if (video) video.playbackRate = 1;
    update({ playback: "idle" });
    refresh();
  }

  function stop() {
    source = null;
    unload();
  }

  function fail(error: VideoError) {
    stop();
    emit("error", error);
  }

  function onHlsError(data: ErrorData) {
    const error = videoErrorFrom(data);
    if (!error) return;
    // hls.js can often restart a decoder that tripped. Give it one try.
    const now = performance.now();
    if (
      error.kind === "media" &&
      data.type === Hls.ErrorTypes.MEDIA_ERROR &&
      now - lastMediaRecovery > MEDIA_RECOVERY_WINDOW_MS
    ) {
      lastMediaRecovery = now;
      hls?.recoverMediaError();
      return;
    }
    fail(error);
  }

  /** The server's clock now. Only asked once a clock has been set. */
  const serverNow = (known: NonNullable<typeof clock>) =>
    Date.now() + known.offsetMs;

  function delayMs(): number | null {
    const playingAt = hls?.playingDate?.getTime();
    if (playingAt === undefined || !clock) return null;
    return serverNow(clock) - playingAt;
  }

  function jump(ms: number) {
    const details = hls?.latestLevelDetails;
    if (!video || !details) return;
    // No further back than the playlist goes, and no nearer its end than
    // hls.js itself would start.
    const earliest = details.edge - details.totalduration;
    const latest = details.edge - details.targetduration;
    video.currentTime = Math.min(
      Math.max(video.currentTime + ms / 1000, earliest),
      latest,
    );
  }

  function bufferedAheadMs(): number {
    if (!video) return 0;
    const { buffered, currentTime } = video;
    for (let index = 0; index < buffered.length; index++) {
      if (
        buffered.start(index) <= currentTime &&
        currentTime <= buffered.end(index)
      ) {
        return (buffered.end(index) - currentTime) * 1000;
      }
    }
    return 0;
  }

  /**
   * Tells hls.js how far from the end of the playlist the target delay is.
   * It starts a live stream that far back, and goes back there if playback
   * ever falls out of the playlist. The playlist's timestamps say what the
   * distance must be for the picture to be the moment the server's clock
   * asks for.
   */
  function aimAtTargetDelay(player: Hls, details: LevelDetails) {
    const endsAt = details.fragments.at(-1)?.endProgramDateTime;
    if (!clock || !details.live || !endsAt) return;
    const wanted = serverNow(clock) - clock.targetDelayMs;
    // hls.js counts from where it reckons the end is by now: the end of
    // the playlist plus the time since it was read.
    player.targetLatency = (endsAt - wanted) / 1000 + details.age;
  }

  /** Measures the delay behind live and applies what `sync` answers. */
  function holdDelay() {
    const playingAt = hls?.playingDate?.getTime();
    if (
      !video ||
      !clock ||
      playingAt === undefined ||
      state.playback !== "playing"
    ) {
      return;
    }
    const correction = sync({
      serverNow: serverNow(clock),
      playingAt,
      targetDelayMs: clock.targetDelayMs,
      playbackRate: video.playbackRate,
      bufferedAheadMs: bufferedAheadMs(),
    });
    if (video.playbackRate !== correction.playbackRate) {
      video.playbackRate = correction.playbackRate;
    }
    if (correction.jumpMs) jump(correction.jumpMs);
  }

  /** Starts the chosen stream in the attached element, when there are both. */
  function start() {
    unload();
    if (!video || !source) return;
    if (!Hls.isSupported()) {
      fail({ kind: "media" });
      return;
    }
    const server = `${homeServerUrl}/`;
    const player = new Hls({
      ...captionTrackNames,
      // What has played is of no use: nothing rewinds in v1.
      backBufferLength: 30,
      manifestLoadPolicy: withRetries(Hls.DefaultConfig.manifestLoadPolicy),
      playlistLoadPolicy: withRetries(Hls.DefaultConfig.playlistLoadPolicy),
      fragLoadPolicy: withRetries(Hls.DefaultConfig.fragLoadPolicy),
      xhrSetup(xhr, url) {
        // Opening the request here is how hls.js lets an address be changed.
        // The passcode goes only to the home server.
        const carries = passcode !== null && url.startsWith(server);
        xhr.open("GET", carries ? withPasscodeQuery(url, passcode) : url, true);
      },
    });
    hls = player;
    player.on(Hls.Events.MANIFEST_PARSED, refresh);
    player.on(Hls.Events.AUDIO_TRACKS_UPDATED, refresh);
    // "Switching" is the switch being accepted. The sound follows.
    player.on(Hls.Events.AUDIO_TRACK_SWITCHING, refresh);
    // Each time the playlist is read. The first time is just before hls.js
    // asks where a live stream starts.
    player.on(Hls.Events.LEVEL_UPDATED, (_event, { details }) =>
      aimAtTargetDelay(player, details),
    );
    player.on(Hls.Events.ERROR, (_event, data) => onHlsError(data));
    player.loadSource(homeServerUrl + source.playlistPath);
    player.attachMedia(video);
    syncTimer = setInterval(holdDelay, SYNC_INTERVAL_MS);
    update({ playback: "loading" });
    play();
  }

  function detach() {
    attached?.abort();
    attached = null;
    captions?.stop();
    captions = null;
    screen?.stop();
    screen = null;
    unload();
    video = null;
  }

  function attach(element: HTMLVideoElement | null) {
    if (element === video) return;
    detach();
    if (!element) return;
    video = element;
    attached = new AbortController();
    const { signal } = attached;

    // Muted and inline is what lets a picture start without a click (P1),
    // and inline is what keeps an iPhone from going full screen by itself.
    video.playsInline = true;
    video.controls = false;
    video.muted = state.muted;
    video.volume = state.volume;

    function screenChanged() {
      captions?.setDrawnByBrowser(screen?.videoAlone() ?? false);
      // An iPhone pauses the picture as it leaves full screen.
      if (video?.paused && !screen?.videoAlone()) play();
      refresh();
    }
    screen = watchScreenModes(video, {
      container: container ?? (() => element.ownerDocument.documentElement),
      onChange: screenChanged,
    });
    captions = watchCaptions(video, {
      wanted: wantedCaptions,
      drawnByBrowser: screen.videoAlone(),
      onChange: refresh,
    });

    const on = (event: string, listener: () => void) =>
      element.addEventListener(event, listener, { signal });
    on("playing", () => update({ playback: "playing" }));
    on("waiting", () => {
      if (hls && state.playback === "playing") update({ playback: "stalled" });
    });
    on("pause", () => {
      if (!hls) return;
      // Nothing in v1 pauses live TV. Only the system's own controls can,
      // and those show only while the video is on screen by itself.
      if (screen?.videoAlone()) update({ playback: "paused" });
      else play();
    });
    on("ended", () => {
      if (hls) fail({ kind: "ended" });
    });
    on("volumechange", () =>
      update({ muted: element.muted, volume: element.volume }),
    );

    start();
  }

  function setClock(
    { serverTime, targetDelayMs }: ClockReading,
    heard?: Heard,
  ) {
    const receivedAt = heard?.receivedAt ?? Date.now();
    const readAt = (receivedAt + (heard?.sentAt ?? receivedAt)) / 2;
    clock = { offsetMs: serverTime - readAt, targetDelayMs };
  }

  return {
    attach,
    load(next, heard) {
      source = next;
      setClock(next, heard);
      start();
    },
    stop,
    setClock,
    play,
    setMuted(muted) {
      if (video) video.muted = muted;
      update({ muted });
      if (video?.paused) play();
    },
    setVolume(next) {
      const volume = Math.min(Math.max(next, 0), 1);
      if (video) video.volume = volume;
      update({ volume });
    },
    setCaptionTrack(id) {
      wantedCaptions = id;
      captions?.choose(id);
    },
    setAudioTrack(id) {
      const index = audioTracks()?.findIndex((track) => track.id === id) ?? -1;
      if (hls && index !== -1 && hls.audioTracks.length > 0) {
        hls.audioTrack = index;
      }
    },
    setPictureInPicture: async (on) => screen?.setPictureInPicture(on),
    setFullScreen: async (on) => screen?.setFullScreen(on),
    getState: () => state,
    delayMs,
    on(event, listener) {
      listeners[event].add(listener);
      return () => {
        listeners[event].delete(listener);
      };
    },
    destroy() {
      source = null;
      detach();
      listeners.change.clear();
      listeners.error.clear();
    },
  };
}
