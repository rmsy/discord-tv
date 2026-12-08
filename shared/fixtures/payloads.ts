// One example of everything the site and the home server send each other.
import type {
  ErrorResponse,
  HeartbeatRequest,
  HeartbeatResponse,
  LeaveRequest,
  PushedEvent,
  SessionId,
  SiteConfig,
  StreamTracks,
  TuneFailure,
  WatchRequest,
  WatchResponse,
} from "../index";
import { HOUR, MINUTE, NOW } from "./schedule";

/** What the site's Worker answers at `/config`. */
export const siteConfig: SiteConfig = {
  contactName: "Isaac",
  homeServerUrl: "https://tv-home.isaacmoore.me",
};

export const sessionId: SessionId = "Zk3vQ9xT2mB7nR4pLw8J";

const playbackClock = { serverTime: NOW, targetDelayMs: 8000 };

export const watchRequests = {
  /** A first request, with no session yet. */
  start: { channel: "7.1" },
  /** A change of channel by a viewer who is already watching. */
  change: { channel: "9.1", sessionId },
  /**
   * The page asking again by itself for a channel that stopped, half an
   * hour before "Still watching?".
   */
  retry: { channel: "7.1", sessionId, retry: { asksInMs: 30 * MINUTE } },
} satisfies Record<string, WatchRequest>;

export const watchResponses = {
  /** Nobody was on the channel, so it was tuned for this viewer. */
  started: {
    sessionId,
    channel: "9.1",
    joined: false,
    playlistPath: "/hls/9.1/index.m3u8",
    heartbeatIntervalMs: 10_000,
    ...playbackClock,
  },
  /** The channel was already on for someone else. */
  joined: {
    sessionId,
    channel: "7.1",
    joined: true,
    playlistPath: "/hls/7.1/index.m3u8",
    heartbeatIntervalMs: 10_000,
    ...playbackClock,
  },
} satisfies Record<string, WatchResponse>;

export const heartbeatRequests = {
  still: { sessionId, interacted: false },
  /** Also what "Keep watching" sends. */
  interacted: { sessionId, interacted: true },
} satisfies Record<string, HeartbeatRequest>;

export const heartbeatResponses = {
  /** The viewer has just interacted, so the idle time starts over. */
  watching: {
    ...playbackClock,
    stillWatching: {
      asksAt: NOW + 2 * HOUR,
      stopsAt: NOW + 2 * HOUR + MINUTE,
    },
  },
  /** Two hours without interaction: the stream stops in 60 seconds (D9). */
  asked: {
    ...playbackClock,
    stillWatching: { asksAt: NOW, stopsAt: NOW + MINUTE },
  },
} satisfies Record<string, HeartbeatResponse>;

export const leaveRequest: LeaveRequest = { sessionId };

/** Three channels on, five friends watching, as the screens draw it. */
export const viewers = { "5.1": 1, "7.1": 3, "11.1": 1 };

/** Four channels on and nothing else can be tuned, as "Channel unavailable" draws it. */
export const viewersWhenBusy = { "5.1": 1, "7.1": 3, "11.1": 1, "20.1": 2 };
export const joinableWhenBusy = Object.keys(viewersWhenBusy);

export const pushedEvents = {
  snapshot: {
    type: "snapshot",
    viewers,
    availability: { anyChannel: true },
  },
  viewers: { type: "viewers", viewers: viewersWhenBusy },
  availability: {
    type: "availability",
    availability: { anyChannel: false, joinable: joinableWhenBusy },
  },
} satisfies Record<string, PushedEvent>;

export const tuneFailures = {
  allTunersBusy: { error: "all_tuners_busy", joinable: joinableWhenBusy },
  noSignal: { error: "no_signal" },
  tuneFailed: { error: "tune_failed" },
} satisfies Record<string, TuneFailure>;

export const errorResponses = {
  unauthorized: { error: "unauthorized" },
  badRequest: { error: "bad_request" },
  unknownChannel: { error: "unknown_channel" },
  unknownSession: { error: "unknown_session" },
  ...tuneFailures,
  serverError: { error: "server_error" },
} satisfies Record<string, ErrorResponse>;

export const streamTracks = {
  /** As the captions and audio menu draws it. */
  several: {
    captions: [
      { id: "cc1", label: "English", language: "en" },
      { id: "cc3", label: "Spanish", language: "es" },
    ],
    audio: [
      { id: "audio-1", label: "English", language: "en" },
      { id: "audio-2", label: "Spanish", language: "es" },
      { id: "audio-3", label: "Descriptive audio", language: "en" },
    ],
  },
  noCaptions: {
    captions: [],
    audio: [
      { id: "audio-1", label: "English", language: "en" },
      { id: "audio-2", label: "Spanish", language: "es" },
    ],
  },
  /** One of each label D30 adds, the longest last. */
  everyAudioLabel: {
    captions: [{ id: "cc1", label: "English", language: "en" }],
    audio: [
      { id: "audio-1", label: "English", language: "en" },
      { id: "audio-2", label: "English 2", language: "en" },
      { id: "audio-3", label: "Audio", language: null },
      { id: "audio-4", label: "Descriptive audio (Spanish)", language: "es" },
    ],
  },
  oneAudioTrack: {
    captions: [{ id: "cc1", label: "English", language: "en" }],
    audio: [{ id: "audio-1", label: "English", language: "en" }],
  },
} satisfies Record<string, StreamTracks>;
