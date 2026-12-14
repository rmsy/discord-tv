// Everything about playing the stream, with no UI: one wrapper around hls.js
// that the pages drive. It follows what the checks on the real device found
// (docs/findings/captions.md and audio.md).
import {
  withPasscodeQuery,
  type AudioTrack,
  type StreamTracks,
  type Timestamp,
  type WatchResponse,
} from "@discord-tv/shared";
import Hls, { Events, type ErrorData } from "hls.js";
import { reportVideoError } from "../monitoring/video";
import {
  CAPTION_LABELS,
  captionRows,
  captionTextTracks,
  captionTrackId,
  describeCaptionTrack,
} from "./captions";
import {
  restartMayHelp,
  videoErrorOf,
  type VideoError,
  type VideoErrorKind,
} from "./errors";
import { watchPresentation, type PresentationState } from "./presentation";
import { createStore, type Readable } from "./store";
import {
  sameSpeed,
  sync,
  timeJump,
  timeSpeedChange,
  UNTIMED,
  UNTIMED_JUMP,
} from "./sync";

/**
 * What sync needs from the home server (T5). Every `WatchResponse` and
 * `HeartbeatResponse` is one.
 */
export type PlaybackClock = Pick<WatchResponse, "serverTime" | "targetDelayMs">;

/** A stream to play. A `WatchResponse` gives all of it but the address. */
export interface VideoSource extends PlaybackClock {
  /** The whole address of the stream's playlist: the home server's, then `playlistPath`. */
  url: string;
}

export interface VideoState extends PresentationState {
  /**
   * - `idle`: nothing is loaded. It was never asked for, was stopped, or failed.
   * - `loading`: a stream is loaded and its picture has not started.
   * - `playing`: the picture is moving.
   * - `waiting`: the picture has stopped for more of the stream.
   * - `paused`: the picture is stopped, by the browser, the viewer's device
   *   or the viewer in a picture in picture window. Where the engine may, it
   *   starts it again by itself within a moment; see `held`.
   */
  playback: "idle" | "loading" | "playing" | "waiting" | "paused";
  /**
   * True while a `paused` picture waits for the viewer, and the engine will
   * not start it by itself: the browser refused to start it, a stuck picture
   * could not be moved, or it was paused in picture in picture. `resume`
   * from the viewer's click or tap starts it. This is when a page offers
   * the viewer a way to play: a pause the engine undoes lasts only a moment.
   */
  held: boolean;
  muted: boolean;
  /** From 0 to 1. */
  volume: number;
  /**
   * What the stream carries and which sound is playing, or null until the
   * stream has said. A caption track is listed only once its first words
   * have arrived, a second or two into the picture, so the list can grow.
   */
  stream: { tracks: StreamTracks; audioTrack: string } | null;
  /**
   * The caption track the viewer chose, or null when captions are off. It
   * outlasts a change of stream, so it can name a track this stream has not
   * shown yet, or never will.
   */
  captionTrack: string | null;
}

/** This browser's clock when a request left and when its answer came back. */
export interface ClockTiming {
  sentAt: Timestamp;
  receivedAt: Timestamp;
}

export interface CaptionsOnScreen {
  /** The rows of caption text to draw over the picture now, from the top down. */
  rows: string[];
}

export interface VideoEngineOptions {
  /** Sent with every playlist and segment request (D16). */
  passcode: string;
}

export interface VideoEngine {
  /**
   * The one video element, for `Picture` to put on the page. It is the same
   * element for every stream, so a viewer who has unmuted stays unmuted and
   * picture in picture stays open across a change of channel.
   */
  readonly video: HTMLVideoElement;
  readonly state: Readable<VideoState>;
  /** Apart from `state` because it changes several times a second. */
  readonly captions: Readable<CaptionsOnScreen>;

  /** Plays a stream in place of whatever was playing. */
  load: (source: VideoSource) => void;
  /** Stops the stream and every request for it. The viewer's choices stay. */
  stop: () => void;
  /**
   * Takes the home server's clock from a heartbeat's answer. It has the
   * shape of the heartbeat's `onAnswer`. With `timing`, the time the answer
   * spent on the way is taken out.
   */
  setClock: (clock: PlaybackClock, timing?: ClockTiming) => void;
  /**
   * How far the picture is behind the home server's clock right now, or null
   * while that cannot be told.
   */
  delayMs: () => number | null;

  /**
   * Starts a `paused` picture. A browser that refused to start it by itself
   * needs the viewer's click or tap behind this.
   */
  resume: () => void;
  /** Unmuting needs the viewer's click or tap behind it. */
  setMuted: (muted: boolean) => void;
  /** From 0 to 1. An iPhone has no volume of its own and ignores it. */
  setVolume: (volume: number) => void;
  /** Null turns captions off. */
  setCaptionTrack: (id: string | null) => void;
  /** The picture does not stop, and the new sound follows in about 0.3 seconds. */
  setAudioTrack: (id: string) => void;
  togglePictureInPicture: () => void;
  toggleFullScreen: () => void;

  /**
   * Hears why the picture stopped. The stream is already unloaded by then.
   * Returns the function that stops listening.
   */
  onError: (listener: (error: VideoError) => void) => () => void;
  /**
   * Stops every request and frees the video element. The engine is of no
   * use after.
   */
  destroy: () => void;
}

/**
 * How much already played picture is kept. Nothing goes back to it: sync only
 * slows a picture that is ahead, and a stuck picture is stepped forward. The
 * few seconds are a margin, not a need: hls.js never removes the segment
 * playing or the one before it.
 */
const BACK_BUFFER_SECONDS = 6;

/** How long a paused picture is left alone after the last try to start it. */
const RESUME_AGAIN_AFTER_MS = 1000;

/** How often a playing picture is checked for having stuck. */
const STUCK_CHECK_EVERY_MS = 250;

/**
 * How long a playing picture with the stream loaded ahead of it may stand
 * still before it counts as stuck, and how long it must then move to count
 * as started again. Coming back from an iPhone's full screen player it
 * stands still for about 0.4 seconds before it moves by itself.
 */
const STUCK_AFTER_MS = 1000;

/**
 * How far the picture's position may change and still be standing still: a
 * browser can round a position it was moved to.
 */
const STANDING_STILL_WITHIN_S = 0.05;

/**
 * How much of the stream must be loaded past the moment on screen for a
 * picture that stands still to be stuck, not waiting for more.
 */
const STUCK_WITH_LOADED_AHEAD_S = 0.5;

/** How far a stuck picture is moved on to start it again. */
const UNSTICK_STEP_S = 0.1;

/**
 * How long after the picture left picture in picture, or full screen, a
 * pause still counts as made there. Coming out of an iPhone's full screen
 * player, the pause is told about 0.3 seconds after the change of place.
 */
const PICTURE_IN_PICTURE_PAUSES_WITHIN_MS = 1000;

/** How long after hls.js restarted the decoder a failure may restart it again. */
const RESTART_DECODER_AGAIN_AFTER_MS = 30_000;

/**
 * How long after a change of speed an unmute is taken to be the browser's
 * own doing, not the viewer's. The browser's follows the change by as long
 * as its player takes to take up the new speed.
 */
const SPEED_UNMUTES_WITHIN_MS = 2000;

/**
 * How long one reading of the server's clock is kept over a less certain
 * newer one. The two clocks drift apart, so none is kept for good.
 */
const CLOCK_READING_GOOD_FOR_MS = 60_000;

/** How far the server's clock is ahead of this browser's, as one answer told it. */
interface ClockReading {
  aheadMs: number;
  /** The most `aheadMs` can be wrong by: half the answer's round trip. */
  uncertaintyMs: number;
  takenAt: Timestamp;
}

const describeAudioTrack = (
  track: { name: string; lang?: string },
  index: number,
): AudioTrack => ({
  id: String(index),
  label: track.name,
  language: track.lang || null,
});

export function createVideoEngine({
  passcode,
}: VideoEngineOptions): VideoEngine {
  const video = document.createElement("video");
  // Muted, so that it may start without a click (P1).
  video.muted = true;
  video.autoplay = true;
  // Without this an iPhone opens its own full screen player to play at all.
  video.playsInline = true;
  const page = video.ownerDocument;

  /** Ends with the engine, and every listener below with it. */
  const lifetime = new AbortController();
  const { signal } = lifetime;

  const presentation = watchPresentation(video, onPresentationChange, signal);
  const state = createStore<VideoState>({
    playback: "idle",
    held: false,
    muted: video.muted,
    volume: video.volume,
    stream: null,
    captionTrack: null,
    ...presentation.read(),
  });
  const captions = createStore<CaptionsOnScreen>({ rows: [] });
  const errorListeners = new Set<(error: VideoError) => void>();

  let hls: Hls | null = null;
  let clock: ClockReading | null = null;
  let targetDelayMs: number | null = null;
  /** The mute the engine or the viewer last asked for. */
  let wantMuted = video.muted;
  let speedChangedAt = -Infinity;
  /** What a change of speed costs this browser, kept from stream to stream. */
  let speedCost = UNTIMED;
  /**
   * True once the picture waited, was paused or was moved by anything but
   * its speed, or the clock it is measured by was read afresh, until sync is
   * next asked: what it lost was not lost to a change of speed.
   */
  let interrupted = false;
  /** What a jump costs this browser, kept from stream to stream. */
  let jumpCost = UNTIMED_JUMP;
  /**
   * True once sync moved the picture while it stood still, until it is
   * seen moving again. It waits at the target for the stream then, and is
   * not standing still for sync: moving it on as it waits would give up
   * what is loading for it, again at each new playlist on a slow line.
   */
  let jumpedWhileStill = false;
  let decoderRestartedAt = -Infinity;
  let lastResumeAt = -Infinity;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let stuckCheck: ReturnType<typeof setInterval> | null = null;
  /** Where the picture was at the last check. */
  let lastAt = -1;
  /** Since when it has stood still, or when the count last started afresh. */
  let stillSince = 0;
  /** Since when it has moved, or null while it stands still. */
  let movingSince: number | null = null;
  /** True once a stuck picture was moved on, until it plays again. */
  let steppedOn = false;
  let leftPictureInPictureAt = -Infinity;
  let leftFullScreenAt = -Infinity;
  /** True while the captions were last set for the video shown on its own. */
  let captionsAlone = false;
  /** The track the engine itself showed there, if any. */
  let shownAlone: TextTrack | null = null;

  // --- Starting and stopping ---

  function load(source: VideoSource): void {
    if (signal.aborted) return;
    unload();
    setClock(source);
    if (!Hls.isSupported()) return fail("media");

    hls = new Hls({
      // The query, on every playlist and segment: a header would cost a
      // preflight request each time (shared/access.ts).
      xhrSetup(xhr, url) {
        xhr.open("GET", withPasscodeQuery(url, passcode), true);
      },
      // Where the picture starts behind the newest part of the stream.
      liveSyncDuration: source.targetDelayMs / 1000,
      // There is no going back in v1. Left at hls.js's own setting, hours of
      // picture and every caption shown would stay in memory.
      backBufferLength: BACK_BUFFER_SECONDS,
      // Where hls.js itself moves a picture that fell behind the playlist,
      // it would allow a second more for each time the picture waited:
      // short of the target sync holds every viewer to (issue 399).
      liveSyncOnStallIncrease: 0,
      // A stream with no end, which is what tells Safari's picture in
      // picture window and an iPhone's full screen player to say LIVE where
      // they would draw a bar to move along. Left at hls.js's own setting,
      // the video is as long as the playlist has reached so far.
      liveDurationInfinity: true,
      ...CAPTION_LABELS,
    });
    hls.on(Events.AUDIO_TRACKS_UPDATED, readTracks);
    // The request to switch. The sound itself follows a moment later.
    hls.on(Events.AUDIO_TRACK_SWITCHING, readTracks);
    hls.on(Events.ERROR, (_event, data) => onHlsError(data));
    // After hls.js has told the video how far the stream now reaches, and
    // before it moves a picture left behind the playlist itself.
    hls.on(Events.LEVEL_UPDATED, () => standsStill() && keepInStep());
    hls.loadSource(source.url);
    hls.attachMedia(video);

    state.set({ playback: "loading" });
    resume();
    stuckCheck = setInterval(checkStuck, STUCK_CHECK_EVERY_MS);
  }

  /** Lets go of the stream. hls.js stops its requests and empties the video. */
  function unload(): void {
    hls?.destroy();
    hls = null;
    decoderRestartedAt = -Infinity;
    if (resumeTimer !== null) clearTimeout(resumeTimer);
    resumeTimer = null;
    if (stuckCheck !== null) clearInterval(stuckCheck);
    stuckCheck = null;
    forgetStuck();
    jumpedWhileStill = false;
    leftPictureInPictureAt = -Infinity;
    leftFullScreenAt = -Infinity;
    setSpeed(1);
    interruptTimings();
    captions.set({ rows: [] });
    state.set({ playback: "idle", held: false, stream: null });
  }

  function fail(kind: VideoErrorKind, data?: ErrorData): void {
    reportVideoError(kind, data);
    unload();
    for (const listener of [...errorListeners]) listener({ kind });
  }

  function onHlsError(data: ErrorData): void {
    const kind = videoErrorOf(data);
    if (kind === null) return;
    // One that fails again straight after a restart is not going to play.
    const now = performance.now();
    if (
      restartMayHelp(data) &&
      now - decoderRestartedAt > RESTART_DECODER_AGAIN_AFTER_MS
    ) {
      decoderRestartedAt = now;
      hls?.recoverMediaError();
      return;
    }
    fail(kind, data);
  }

  /**
   * Starts the picture, or starts it again. A browser lets sound start by
   * itself only on a page the viewer has already used, so a refusal falls
   * back to muted and the page offers the unmute again. A browser that
   * refuses even that leaves the picture `paused` for the viewer to start.
   */
  function resume(): void {
    const stream = hls;
    lastResumeAt = performance.now();
    video.play().catch((error: unknown) => {
      const notAllowed =
        error instanceof DOMException && error.name === "NotAllowedError";
      if (!notAllowed || hls !== stream) return;
      if (video.muted) return state.set({ playback: "paused", held: true });
      mute(true);
      resume();
    });
  }

  /**
   * The page has no pause of its own, so a picture that something else
   * paused starts again: an iPhone pauses it on the way out of full screen,
   * for one. Not more than once in a while, so that a browser set on pausing
   * is not fought. One held for the viewer is theirs to start.
   */
  function resumeIfPaused(): void {
    const held = state.get().held;
    if (!hls || !video.paused || video.ended || page.hidden || held) return;
    const wait = lastResumeAt + RESUME_AGAIN_AFTER_MS - performance.now();
    if (wait <= 0) return resume();
    resumeTimer ??= setTimeout(() => {
      resumeTimer = null;
      resumeIfPaused();
    }, wait);
  }

  /**
   * The viewer asked, so there is no waiting. A held picture stays held
   * until it plays, so the way to start it stays if this start fails.
   */
  function resumeNow(): void {
    if (!hls || !video.paused) return;
    forgetStuck();
    resume();
  }

  // --- A stuck picture ---

  /**
   * A pause in a picture in picture window is the viewer's: its own pause
   * button, or closing it, which pauses in Safari and in Chrome. That one
   * stays stopped (issue 383). On an iPhone the page counts as on screen for
   * as long as the window is up, with Safari itself long gone, so starting
   * it again would leave the sound playing with nothing to see. Whether the
   * pause or the window's going is told first is the browser's to choose.
   * The pause an iPhone makes on the way out of its full screen player is
   * not the viewer's, even when the way out is into the window.
   */
  function pausedInPictureInPicture(): boolean {
    const now = performance.now();
    if (now - leftFullScreenAt < PICTURE_IN_PICTURE_PAUSES_WITHIN_MS) {
      return false;
    }
    return (
      state.get().pictureInPicture ||
      now - leftPictureInPictureAt < PICTURE_IN_PICTURE_PAUSES_WITHIN_MS
    );
  }

  function forgetStuck(): void {
    lastAt = -1;
    movingSince = null;
    steppedOn = false;
  }

  /**
   * An iPhone that leaves its full screen player after more than a few
   * seconds there can leave the picture standing still while the video says
   * it plays, with no event to say otherwise (issue 242). Calling `play`
   * again does not move it, and a small step on does: so a picture that
   * should play and stands still with the stream loaded ahead of it is
   * moved on a step. If that does not move it, it is paused for the
   * viewer's tap.
   *
   * hls.js notices such a stall too, but only moves a picture on where what
   * is loaded has a gap.
   */
  function checkStuck(): void {
    const now = performance.now();
    const at = video.currentTime;
    const moved = Math.abs(at - lastAt) > STANDING_STILL_WITHIN_S;
    lastAt = at;
    if (moved) {
      // One step, the engine's own or sync's, is not playing again.
      movingSince ??= now;
      if (now - movingSince >= STUCK_AFTER_MS) steppedOn = false;
      stillSince = now;
      return;
    }
    movingSince = null;
    const { playback } = state.get();
    // A step on can leave the video waiting when the stream is all there.
    const mayBeStuck =
      (playback === "playing" || playback === "waiting") &&
      !video.paused &&
      !video.seeking &&
      !page.hidden &&
      (hls?.mainForwardBufferInfo?.len ?? 0) >= STUCK_WITH_LOADED_AHEAD_S;
    if (mayBeStuck && now - stillSince < STUCK_AFTER_MS) return;
    if (mayBeStuck) unstick(at);
    // The step gets as long again to work.
    stillSince = now;
    lastAt = video.currentTime;
  }

  function unstick(at: number): void {
    if (!steppedOn) {
      steppedOn = true;
      video.currentTime = at + UNSTICK_STEP_S;
      return;
    }
    video.pause();
    state.set({ playback: "paused", held: true });
  }

  // --- Tracks ---

  function readTracks(): void {
    if (!hls) return;
    const audio = hls.audioTracks.map(describeAudioTrack);
    // hls.js lists none until it has read the playlist.
    if (audio.length === 0) return;
    state.set({
      stream: {
        tracks: {
          captions: captionTextTracks(video).map(describeCaptionTrack),
          audio,
        },
        audioTrack: String(Math.max(hls.audioTrack, 0)),
      },
    });
  }

  function setAudioTrack(id: string): void {
    const stream = state.get().stream;
    const index = stream?.tracks.audio.findIndex((track) => track.id === id);
    if (!hls || index === undefined || index === -1) return;
    // hls.js would fetch the same sound again.
    if (id === stream?.audioTrack) return;
    // `nextAudioTrack` keeps the sound that is playing and replaces it from
    // a quarter second ahead. `audioTrack` would empty all the sound
    // buffered, under the picture too, and Linux WebKit then never starts
    // the picture again (issue 238).
    hls.nextAudioTrack = index;
  }

  /**
   * Sets the caption tracks to the choice, after taking up any the viewer
   * made in the browser's own player.
   *
   * This runs again whenever the tracks report a change, because a browser
   * can turn a track on by itself a moment after hls.js adds it.
   */
  function applyCaptions(): void {
    takeViewersChoice();
    showCaptions();
  }

  /**
   * While Safari shows the video on its own, its player has a captions menu
   * of its own, and what the viewer picks there is their new choice, back on
   * the page too (issue 243). The engine shows only the chosen track there,
   * so another track showing, or the one it showed no longer showing, is the
   * viewer's doing. No event may tell of it, so the tracks are read each
   * time before they are set.
   */
  function takeViewersChoice(): void {
    if (!captionsAlone) return;
    const chosen = state.get().captionTrack;
    const tracks = captionTextTracks(video);
    const picked = tracks.find(
      (track) => track.mode === "showing" && captionTrackId(track) !== chosen,
    );
    if (picked) {
      state.set({ captionTrack: captionTrackId(picked) });
    } else if (
      shownAlone &&
      shownAlone.mode !== "showing" &&
      tracks.includes(shownAlone)
    ) {
      state.set({ captionTrack: null });
    }
  }

  /**
   * Every caption track is kept loading and unseen, and the page draws the
   * chosen one's words itself, in the design's look. The browser draws them
   * only while Safari shows the video on its own, where the page's drawing
   * does not follow.
   */
  function showCaptions(): void {
    const chosen = state.get().captionTrack;
    const alone = presentation.alone();
    let rows: string[] = [];
    shownAlone = null;
    for (const track of captionTextTracks(video)) {
      const isChosen = captionTrackId(track) === chosen;
      const mode = isChosen && alone ? "showing" : "hidden";
      if (track.mode !== mode) track.mode = mode;
      if (isChosen && alone) shownAlone = track;
      if (isChosen && !alone) rows = captionRows(track);
    }
    captionsAlone = alone;
    captions.set({ rows });
  }

  /** The page's choice: it wins over what the tracks say. */
  function setCaptionTrack(id: string | null): void {
    state.set({ captionTrack: id });
    showCaptions();
  }

  function onTracksChanged(): void {
    readTracks();
    applyCaptions();
  }

  // --- Sound ---

  function mute(muted: boolean): void {
    wantMuted = muted;
    video.muted = muted;
  }

  function setMuted(muted: boolean): void {
    mute(muted);
    // The viewer's click is behind this, so a picture the browser held back
    // may start now.
    resumeNow();
  }

  function setVolume(volume: number): void {
    video.volume = Math.min(Math.max(volume, 0), 1);
  }

  /**
   * WebKit on Linux unmutes the video whenever its speed changes: its player
   * sets the mute of its own pipeline to false, and the element follows
   * (`updatePlaybackRate` in MediaPlayerPrivateGStreamer.cpp). So an unmute
   * nobody asked for, straight after a change of speed, is put back. At any
   * other time it is the viewer's, made where the page cannot see it: in an
   * iPhone's own full screen player, for one.
   */
  function onVolumeChange(): void {
    const speedUnmuted =
      wantMuted &&
      !video.muted &&
      performance.now() - speedChangedAt < SPEED_UNMUTES_WITHIN_MS;
    if (speedUnmuted) {
      video.muted = true;
      return;
    }
    wantMuted = video.muted;
    state.set({ muted: video.muted, volume: video.volume });
  }

  function setSpeed(playbackRate: number): void {
    if (sameSpeed(video.playbackRate, playbackRate)) return;
    speedChangedAt = performance.now();
    video.playbackRate = playbackRate;
  }

  // --- The clock ---

  function setClock(answer: PlaybackClock, timing?: ClockTiming): void {
    const now = Date.now();
    // The server read its clock somewhere between the two, so the middle is
    // the best guess and half the trip is the most it can be wrong by.
    const reading: ClockReading = timing
      ? {
          aheadMs: answer.serverTime - (timing.sentAt + timing.receivedAt) / 2,
          uncertaintyMs: (timing.receivedAt - timing.sentAt) / 2,
          takenAt: now,
        }
      : {
          aheadMs: answer.serverTime - now,
          uncertaintyMs: Infinity,
          takenAt: now,
        };
    if (
      !clock ||
      reading.uncertaintyMs <= clock.uncertaintyMs ||
      now - clock.takenAt > CLOCK_READING_GOOD_FOR_MS
    ) {
      // A jump's timing goes on, from the same moment on the new clock:
      // giving it up would let sync act on a picture that landed ahead and
      // has yet to move on.
      const { timing } = jumpCost;
      if (timing && clock) {
        const movedMs = reading.aheadMs - clock.aheadMs;
        jumpCost = {
          ...jumpCost,
          timing: { ...timing, serverNow: timing.serverNow + movedMs },
        };
      }
      clock = reading;
      interrupted = true;
    }

    if (targetDelayMs === answer.targetDelayMs) return;
    targetDelayMs = answer.targetDelayMs;
    if (hls) hls.targetLatency = targetDelayMs / 1000;
  }

  /** The server's clock now, and the moment on screen on the playlist's clock. */
  function moment(): { serverNow: number; playingAt: number } | null {
    const playingAt = hls?.playingDate?.getTime();
    if (!clock || playingAt === undefined) return null;
    return { serverNow: Date.now() + clock.aheadMs, playingAt };
  }

  function delayMs(): number | null {
    const now = moment();
    return now && now.serverNow - now.playingAt;
  }

  /**
   * The picture was paused, or the stream let go: what it loses from here
   * was lost to neither a change of speed nor a jump. A wait for the stream,
   * or a move, gives up only the timing of a change of speed, since a jump
   * makes both.
   */
  function interruptTimings(): void {
    interrupted = true;
    jumpCost = { ...jumpCost, timing: null };
  }

  /** Not moving, and not until more of the stream loads. */
  function standsStill(): boolean {
    return video.seeking || video.readyState < video.HAVE_FUTURE_DATA;
  }

  /**
   * How far on the browser would move the picture: hls.js gives it the
   * playlist's reach as the part of the stream that can be moved to.
   */
  function reachableAheadMs(): number {
    const { seekable } = video;
    if (seekable.length === 0) return 0;
    return (seekable.end(seekable.length - 1) - video.currentTime) * 1000;
  }

  /**
   * Asks sync what to do, each time the video reports its position. Also
   * as soon as anything moves the picture, when the page is back in sight
   * and when the playlist reaches further: a picture that stands still
   * reports nothing, and hls.js moves one left behind its playlist to a
   * moment of its own choosing, short of the target (issue 399).
   */
  function keepInStep(): void {
    const now = moment();
    if (!hls || targetDelayMs === null || !now) return;
    const still = standsStill();
    if (!still) jumpedWhileStill = false;
    // Started now, from a pause or a new stream, and not yet playing: Safari
    // holds the picture still a moment for the start (issue 405). One that
    // waits to be started is not starting yet.
    const { playback } = state.get();
    const starting =
      !video.paused && (playback === "paused" || playback === "loading");
    const asked = {
      ...now,
      targetDelayMs,
      bufferedAheadMs: (hls.mainForwardBufferInfo?.len ?? 0) * 1000,
      reachableAheadMs: reachableAheadMs(),
      standingStill: still && !jumpedWhileStill,
      starting,
      playbackRate: video.playbackRate,
      speedCost,
      jumpCost,
    };
    const step = sync(asked);
    // A picture asked while it stands still loses time that no change of
    // speed made it lose, until it moves again.
    // A start holds the picture as well, and is no cost of a change of speed.
    speedCost = timeSpeedChange(asked, step, interrupted || still || starting);
    jumpCost = timeJump(asked, step, still);
    // A paused picture waits for whoever starts it, not for the jump. Sync
    // is still held: the picture landed ahead to start on target.
    if (video.paused && jumpCost.timing?.counts) {
      jumpCost = { ...jumpCost, timing: { ...jumpCost.timing, counts: false } };
    }
    interrupted = still || starting;
    setSpeed(step.playbackRate);
    if (!step.jumpMs) return;
    jumpedWhileStill = still;
    video.currentTime += step.jumpMs / 1000;
  }

  // --- What the video and the page report ---

  function onPresentationChange(): void {
    // An iPhone's picture stands still a moment on its way out of full screen.
    interruptTimings();
    const before = state.get();
    const now = presentation.read();
    if (before.pictureInPicture && !now.pictureInPicture) {
      leftPictureInPictureAt = performance.now();
    }
    if (before.fullScreen && !now.fullScreen) {
      leftFullScreenAt = performance.now();
    }
    state.set(now);
    applyCaptions();
  }

  const listening = { signal };
  video.addEventListener(
    "playing",
    () => {
      // Started some other way than by the viewer's tap on the page: by the
      // phone's own controls, for one.
      state.set({ playback: "playing", held: false });
    },
    listening,
  );
  video.addEventListener(
    "waiting",
    () => {
      interrupted = true;
      if (state.get().playback === "playing") {
        state.set({ playback: "waiting" });
      }
    },
    listening,
  );
  video.addEventListener(
    "pause",
    () => {
      interruptTimings();
      // The end of a stream pauses too, and "ended" follows.
      if (!hls || video.ended) return;
      state.set({
        playback: "paused",
        held: state.get().held || pausedInPictureInPicture(),
      });
      resumeIfPaused();
    },
    listening,
  );
  // A stream that says it is over, as ffmpeg's does when it is stopped.
  video.addEventListener("ended", () => hls && fail("ended"), listening);
  // A step on from a stuck picture, hls.js over a gap in the stream or to
  // where it reckons the live edge is, or sync's own jump.
  video.addEventListener(
    "seeking",
    () => {
      interrupted = true;
      keepInStep();
    },
    listening,
  );
  video.addEventListener("volumechange", onVolumeChange, listening);
  video.addEventListener("timeupdate", keepInStep, listening);
  video.textTracks.addEventListener(
    "addtrack",
    ({ track }) => {
      track?.addEventListener("cuechange", applyCaptions, listening);
      onTracksChanged();
    },
    listening,
  );
  video.textTracks.addEventListener("removetrack", onTracksChanged, listening);
  video.textTracks.addEventListener("change", applyCaptions, listening);
  page.addEventListener(
    "visibilitychange",
    () => {
      resumeIfPaused();
      if (!page.hidden) keepInStep();
    },
    listening,
  );

  function destroy(): void {
    if (signal.aborted) return;
    unload();
    lifetime.abort();
    errorListeners.clear();
    video.remove();
  }

  return {
    video,
    state,
    captions,
    load,
    stop: unload,
    setClock,
    delayMs,
    resume: resumeNow,
    setMuted,
    setVolume,
    setCaptionTrack,
    setAudioTrack,
    togglePictureInPicture: presentation.togglePictureInPicture,
    toggleFullScreen: presentation.toggleFullScreen,
    onError(listener) {
      errorListeners.add(listener);
      return () => void errorListeners.delete(listener);
    },
    destroy,
  };
}
