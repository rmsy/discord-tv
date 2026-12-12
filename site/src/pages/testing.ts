import type {
  Availability,
  ViewerCounts,
  WatchRequest,
  WatchResponse,
} from "@discord-tv/shared";
import {
  designChannels,
  HOUR,
  MINUTE,
  sessionId,
} from "@discord-tv/shared/fixtures";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type {
  EventStreamHandlers,
  Failure,
  HomeServerClient,
  Outcome,
  Refusal,
} from "../api";
import type { VideoEngine, VideoErrorKind, VideoState } from "../video";

// The home server and the video engine as the live pages' tests stand them
// in. Each test file mocks `../api` and `../video` itself and hands
// these to `createHomeServerClient` and `createVideoEngine`.

export const PASSCODE = "let me in";
/** T6, as the fake home server keeps it. */
export const IDLE_MS = 2 * HOUR;
export const GRACE_MS = MINUTE;

/** Lets every answer that is ready reach the page. */
export const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
export const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });
const failed = (failure: Failure): Outcome<never> => ({ ok: false, failure });
const refused = (error: Refusal) => failed({ kind: "refused", error });

/** The home server, as far as the page can tell. A test drives it by hand. */
export function fakeServer() {
  /** Watch requests the server has not answered yet, oldest first. */
  const asked: {
    request: WatchRequest;
    signal: AbortSignal | undefined;
    settle: (outcome: Outcome<WatchResponse>) => void;
  }[] = [];
  let pushed: EventStreamHandlers | null = null;
  /** When the viewer last did something, as the server heard it. */
  let idleSince = Date.now();
  const server = {
    /** What every request but a watch fails with. Null while the server is up. */
    down: null as Failure | null,
    channels: designChannels.channels,
    /** False once the server has dropped the page's session. */
    session: true,
  };

  const client = {
    channels: vi.fn<HomeServerClient["channels"]>(() =>
      Promise.resolve(
        server.down ? failed(server.down) : ok({ channels: server.channels }),
      ),
    ),
    // One programme a channel, all day long, that only the guide knows of.
    guide: vi.fn<HomeServerClient["guide"]>(({ from, to }) =>
      Promise.resolve(
        ok({
          from,
          to,
          guideEndsAt: to,
          channels: server.channels.map(({ number }) => ({
            number,
            programmes: [
              {
                title: `Listed on ${number}`,
                subtitle: null,
                startsAt: from,
                endsAt: to,
              },
            ],
          })),
        }),
      ),
    ),
    watch: vi.fn<HomeServerClient["watch"]>(
      (request, { signal } = {}) =>
        new Promise((settle) => {
          asked.push({ request, signal, settle });
          signal?.addEventListener("abort", () =>
            settle(failed({ kind: "aborted" })),
          );
        }),
    ),
    // The idle rule as the home server keeps it (T6).
    heartbeat: vi.fn<HomeServerClient["heartbeat"]>(({ interacted }) => {
      if (server.down) return Promise.resolve(failed(server.down));
      const now = Date.now();
      if (!server.session || now >= idleSince + IDLE_MS + GRACE_MS) {
        server.session = false;
        return Promise.resolve(refused({ error: "unknown_session" }));
      }
      if (interacted) idleSince = now;
      return Promise.resolve(
        ok({
          serverTime: now,
          targetDelayMs: 8000,
          stillWatching: {
            asksAt: idleSince + IDLE_MS,
            stopsAt: idleSince + IDLE_MS + GRACE_MS,
          },
        }),
      );
    }),
    leave: vi.fn<HomeServerClient["leave"]>(() =>
      Promise.resolve(ok<void>(undefined)),
    ),
    leaveOnClose: vi.fn<HomeServerClient["leaveOnClose"]>(),
    events: vi.fn<HomeServerClient["events"]>((handlers) => {
      pushed = handlers;
      return { close: () => void (pushed = null) };
    }),
  } satisfies HomeServerClient;

  async function fails(failure: Failure) {
    asked.shift()?.settle(failed(failure));
    await settle();
  }

  return Object.assign(server, {
    asked,
    client,
    /** The channel of the watch request waiting for an answer. */
    tuning: () => asked[0]?.request.channel ?? null,
    /** The picture is ready: answers the oldest watch request. */
    async answers() {
      const watch = asked.shift();
      if (!watch) throw new Error("No watch request is waiting");
      const { channel, retry } = watch.request;
      // Asking again by itself is not the viewer's doing (T6).
      idleSince =
        Date.now() + Math.min(retry ? retry.asksInMs - IDLE_MS : 0, 0);
      server.session = true;
      watch.settle(
        ok({
          sessionId,
          channel,
          joined: false,
          playlistPath: `/hls/${channel}/index.m3u8`,
          heartbeatIntervalMs: 10_000,
          serverTime: Date.now(),
          targetDelayMs: 8000,
        }),
      );
      await settle();
    },
    /** Answers the oldest watch request with one of the contract's errors. */
    refuses: (error: Refusal) => fails({ kind: "refused", error }),
    /** Answers the oldest watch request as a server that has gone would. */
    fails,
    pushes(event: { viewers?: ViewerCounts; availability?: Availability }) {
      act(() => {
        if (event.viewers) pushed?.onViewers(event.viewers);
        if (event.availability) pushed?.onAvailability(event.availability);
      });
    },
    dropsEvents() {
      act(() => pushed?.onConnection?.(false));
    },
  });
}

/** The video engine, with the picture started and stopped by hand. */
export function fakeEngine() {
  const listeners = new Set<() => void>();
  const errorListeners = new Set<(error: { kind: VideoErrorKind }) => void>();
  let state: VideoState = {
    playback: "idle",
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
  const set = (change: Partial<VideoState>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  const engine = {
    video: document.createElement("video"),
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    captions: { get: () => ({ rows: [] }), subscribe: () => () => {} },
    load: vi.fn<VideoEngine["load"]>(() => set({ playback: "loading" })),
    stop: vi.fn(() => set({ playback: "idle", held: false, stream: null })),
    setClock: vi.fn(),
    delayMs: () => null,
    resume: vi.fn(),
    setMuted: vi.fn((muted: boolean) => set({ muted })),
    setVolume: vi.fn((volume: number) => set({ volume })),
    setCaptionTrack: vi.fn(),
    setAudioTrack: vi.fn(),
    togglePictureInPicture: vi.fn(),
    toggleFullScreen: vi.fn(),
    onError: (listener: (error: { kind: VideoErrorKind }) => void) => {
      errorListeners.add(listener);
      return () => void errorListeners.delete(listener);
    },
    destroy: vi.fn(),
  } satisfies VideoEngine;
  return {
    engine,
    /** The picture is moving. */
    async plays() {
      act(() => set({ playback: "playing", held: false }));
      await settle();
    },
    /** The browser changes, or says, what it does with the picture. */
    presents(change: Partial<VideoState>) {
      act(() => set(change));
    },
    /**
     * The picture is stopped and waits for the viewer: the browser will not
     * start it by itself, or it was paused in picture in picture.
     */
    holds() {
      act(() => set({ playback: "paused", held: true }));
    },
    /** Something paused the picture, and the engine is about to start it again. */
    pauses() {
      act(() => set({ playback: "paused", held: false }));
    },
    /** The picture stopped, as the engine reports it. */
    async stops(kind: VideoErrorKind) {
      act(() => {
        set({ playback: "idle", held: false, stream: null });
        for (const listener of [...errorListeners]) listener({ kind });
      });
      await settle();
    },
  };
}

export type FakeServer = ReturnType<typeof fakeServer>;
export type FakeEngine = ReturnType<typeof fakeEngine>;
