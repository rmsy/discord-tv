// The server's state, and the interface of every pure module in this folder.
// Tickets 11 to 15 fill the modules. Nothing here does I/O or reads a clock.
import type {
  Availability,
  Channel,
  ChannelLogo,
  ChannelNumber,
  GuideChannel,
  NowNext,
  Programme,
  SessionId,
  Timestamp,
  ViewerCounts,
} from "@discord-tv/shared";
import { z } from "zod";

// ---------------------------------------------------------------------------
// The device, as docs/findings/device.md found it. The device leaves a field
// out instead of sending zero or null, so most are optional.
// ---------------------------------------------------------------------------

/** `GET /discover.json`. */
export const deviceDiscoverSchema = z.object({
  /** How many tuners the device has. Never assume four. */
  TunerCount: z.number().int().positive(),
  /** Needed for the guide download. Never logged and never stored. */
  DeviceAuth: z.string().min(1),
  DeviceID: z.string().optional(),
  ModelNumber: z.string().optional(),
  FirmwareVersion: z.string().optional(),
});
export type DeviceDiscover = z.infer<typeof deviceDiscoverSchema>;

/** One channel of `GET /lineup.json`, with or without `?show=all&tuning`. */
export const deviceLineupEntrySchema = z.object({
  /** "2.1", "55.12" or "5007". */
  GuideNumber: z.string().min(1),
  /** Not unique. Eight channels are named "Unknown". */
  GuideName: z.string(),
  /** "MPEG2", "H264" or "HEVC" today. */
  VideoCodec: z.string().optional(),
  /** "AC3" or "AC4" today. One ATSC 3.0 channel has none. */
  AudioCodec: z.string().optional(),
  /** 1 when set, absent otherwise. */
  HD: z.number().optional(),
  /** 1 when set, absent otherwise. */
  DRM: z.number().optional(),
  /** Only with `?tuning`: "8vsb" or "atsc3". */
  Modulation: z.string().optional(),
  Frequency: z.number().optional(),
  ProgramNumber: z.number().optional(),
  TransportStreamID: z.number().optional(),
  /**
   * Written from the address the device was asked on. The server builds
   * stream addresses itself and does not follow this.
   */
  URL: z.string().optional(),
});
export type DeviceLineupEntry = z.infer<typeof deviceLineupEntrySchema>;

export const deviceLineupSchema = z.array(deviceLineupEntrySchema);

/**
 * One tuner of `GET /status.json`. A tuner is in use when it has any field
 * besides `Resource`, so fields this schema does not name are kept.
 */
export const deviceTunerStatusSchema = z.looseObject({
  /** "tuner0" to "tuner3". */
  Resource: z.string().min(1),
  /** The `GuideNumber`. Absent when the tuner was tuned by frequency. */
  VctNumber: z.string().optional(),
  VctName: z.string().optional(),
  Frequency: z.number().optional(),
  SignalStrengthPercent: z.number().optional(),
  SignalQualityPercent: z.number().optional(),
  SymbolQualityPercent: z.number().optional(),
  /** The client's address: bare IPv4, or IPv6 in brackets. */
  TargetIP: z.string().optional(),
  NetworkRate: z.number().optional(),
});
export type DeviceTunerStatus = z.infer<typeof deviceTunerStatusSchema>;

export const deviceStatusSchema = z.array(deviceTunerStatusSchema);

// ---------------------------------------------------------------------------
// lineup.ts (ticket 11)
// ---------------------------------------------------------------------------

/**
 * A channel friends can watch, with what the server needs to stream it. The
 * device has no logos, so it has none: `/channels` takes each from the guide.
 */
export interface LineupChannel extends Omit<Channel, "logo"> {
  /** As the device names it, "MPEG2" or "H264" today. Null if it names none. */
  videoCodec: string | null;
  hd: boolean;
}

export interface LineupCore {
  /**
   * The channels friends can watch, in the order they are listed (C1, D7).
   * Hidden channels are left out, and so do not exist for anything else.
   */
  filterLineup: (lineup: readonly DeviceLineupEntry[]) => LineupChannel[];
}

// ---------------------------------------------------------------------------
// tuners.ts (ticket 12)
// ---------------------------------------------------------------------------

/** A tuner the server holds for one channel, however many watch it (T1). */
export interface TunerSlot {
  channel: ChannelNumber;
  /**
   * The device's name for the tuner, from the stream reply's
   * `X-HDHomeRun-Resource` header. Null until the device has answered, which
   * for a channel with no signal it never does.
   */
  resource: string | null;
  /** When the tuner was asked for, which tells a slow tune from a lost one. */
  requestedAt: Timestamp;
}

/** A tuner someone at home is using (T4). */
export interface HomeTuner {
  resource: string;
  /** Null when the tuner was tuned by frequency. */
  channel: ChannelNumber | null;
}

export interface TunerState {
  /** From the device's `TunerCount`. */
  tunerCount: number;
  slots: readonly TunerSlot[];
  home: readonly HomeTuner[];
}

export type TunerDecision =
  /** A tuner was taken for the channel. The caller starts its transcode. */
  | { kind: "start" }
  /** The channel already has a tuner, starting or on. Nothing new is taken. */
  | { kind: "join" }
  /** No tuner is free. `joinable` lists the channels the server has on (T3). */
  | { kind: "busy"; joinable: ChannelNumber[] };

export interface TunersCore {
  createTunerState: (tunerCount: number) => TunerState;
  /**
   * Asks for a tuner for a channel. Two requests for the same new channel
   * give one "start" and one "join".
   */
  requestTuner: (
    state: TunerState,
    channel: ChannelNumber,
    now: Timestamp,
  ) => { state: TunerState; decision: TunerDecision };
  /** Records which of the device's tuners a channel was given. */
  tunerOpened: (
    state: TunerState,
    channel: ChannelNumber,
    resource: string,
  ) => TunerState;
  /** Frees a channel's tuner: its last viewer left, or it never started. */
  releaseTuner: (state: TunerState, channel: ChannelNumber) => TunerState;
  /** Replaces the tuners in use at home with what the device now reports. */
  setHomeTuners: (state: TunerState, home: readonly HomeTuner[]) => TunerState;
  /** What pages are told. It never carries a count of tuners (D5). */
  tunerAvailability: (state: TunerState) => Availability;
}

// ---------------------------------------------------------------------------
// sessions.ts (ticket 13)
// ---------------------------------------------------------------------------

/** One page watching one channel. Nothing else about a viewer is kept (A5). */
export interface Session {
  id: SessionId;
  channel: ChannelNumber;
  lastHeartbeatAt: Timestamp;
  /**
   * "Still watching?" is asked `idleTimeoutMs` after this, and the session
   * is released `idleGraceMs` later still (T6, D9). Both moments go out in
   * `HeartbeatResponse.stillWatching`.
   */
  lastInteractionAt: Timestamp;
}

export interface SessionState {
  sessions: ReadonlyMap<SessionId, Session>;
}

/** All durations, so tests can shorten them. */
export interface SessionSettings {
  /** What `WatchResponse.heartbeatIntervalMs` tells the page. */
  heartbeatIntervalMs: number;
  /** A session silent for this long is dropped. */
  heartbeatTimeoutMs: number;
  /** Without interaction for this long, "Still watching?" shows. 2 hours (T6). */
  idleTimeoutMs: number;
  /** How long "Still watching?" waits for an answer. 60 seconds (D9). */
  idleGraceMs: number;
}

export type SessionEffect =
  /** The counts changed. Carries all of them. */
  | { type: "viewers"; viewers: ViewerCounts }
  /** The channel's last viewer left or was released. Its tuner can go. */
  | { type: "channel-empty"; channel: ChannelNumber };

export interface SessionStep {
  state: SessionState;
  /** What the caller announces or acts on, in order. */
  effects: SessionEffect[];
}

export interface SessionsCore {
  createSessionState: () => SessionState;
  /**
   * Puts a session on a channel once its picture is ready: a new session, or
   * a move from the channel it was on. The caller makes up the id.
   */
  watchChannel: (
    state: SessionState,
    sessionId: SessionId,
    channel: ChannelNumber,
    now: Timestamp,
  ) => SessionStep;
  /**
   * Keeps a session alive. `interacted` restarts the idle time, which also
   * answers "Still watching?". `session` is null when the server has no such
   * session.
   */
  heartbeat: (
    state: SessionState,
    sessionId: SessionId,
    interacted: boolean,
    now: Timestamp,
  ) => SessionStep & { session: Session | null };
  leaveSession: (state: SessionState, sessionId: SessionId) => SessionStep;
  /**
   * Run on every clock tick: drops sessions that went silent, and releases
   * the ones that were asked "Still watching?" and did not answer in time.
   */
  tickSessions: (
    state: SessionState,
    settings: SessionSettings,
    now: Timestamp,
  ) => SessionStep;
  viewerCounts: (state: SessionState) => ViewerCounts;
}

// ---------------------------------------------------------------------------
// ffmpeg-args.ts (ticket 14)
// ---------------------------------------------------------------------------

/**
 * VideoToolbox on the Mac, x264 in CI (D21). Only x264 carries captions:
 * ffmpeg's VideoToolbox encoder damages the stream when asked to (#55).
 */
export type Encoder = "videotoolbox" | "x264";

/**
 * The playlist a page loads, inside a channel's HLS folder. The supervisor
 * writes it, with a label for each audio track, once ffmpeg's own playlists
 * exist, and the watch route answers with its address. `ffmpeg-args.ts`
 * names the playlists ffmpeg writes beside it.
 */
export const ENTRY_PLAYLIST = "index.m3u8";

export interface TranscodeRequest {
  channel: LineupChannel;
  encoder: Encoder;
  /** 2 in v1 (S1). */
  segmentSeconds: number;
  /**
   * The channel's own HLS folder. `ENTRY_PLAYLIST` is written into it. Its
   * path cannot contain a percent sign, which ffmpeg reads as a pattern.
   */
  outputDir: string;
  /**
   * How many audio tracks the stream has, at least one. Only the stream
   * says, so the supervisor reads its first bytes before it starts ffmpeg.
   * ffmpeg stops when told of a track that is not there.
   */
  audioTrackCount: number;
}

export interface FfmpegArgsCore {
  /**
   * The arguments after `ffmpeg` for one channel. Input is read from stdin,
   * because the supervisor opens the device's stream itself. Throws when
   * `outputDir` contains a percent sign or `audioTrackCount` is not a whole
   * number of 1 or more.
   */
  ffmpegArgs: (request: TranscodeRequest) => string[];
}

// ---------------------------------------------------------------------------
// guide.ts (ticket 15)
// ---------------------------------------------------------------------------

/** The parsed guide. Plain data, so it can be cached on disk as JSON. */
export interface Guide {
  downloadedAt: Timestamp;
  /** Each channel's programmes in order, without overlaps. */
  programmes: Readonly<Record<ChannelNumber, readonly Programme[]>>;
  /**
   * Each channel's logo that the server has a copy of (D33). A channel
   * missing here has none. Left out of a guide before its logos are known.
   */
  logos?: Readonly<Record<ChannelNumber, ChannelLogo>>;
}

/** Every function takes null for "no guide yet" and answers without titles. */
export interface GuideCore {
  nowAndNext: (
    guide: Guide | null,
    channel: ChannelNumber,
    now: Timestamp,
  ) => NowNext;
  /**
   * One row per channel asked for, in that order, with every programme that
   * is on at some point between `from` and `to`.
   */
  guideWindow: (
    guide: Guide | null,
    channels: readonly ChannelNumber[],
    from: Timestamp,
    to: Timestamp,
  ) => GuideChannel[];
  /** Where the guide's data ends, for `GuideResponse.guideEndsAt`. */
  guideEndsAt: (guide: Guide | null) => Timestamp | null;
}

// ---------------------------------------------------------------------------
// Everything together
// ---------------------------------------------------------------------------

/** What the runtime's state container holds. */
export interface ServerState {
  channels: readonly LineupChannel[];
  tuners: TunerState;
  sessions: SessionState;
  guide: Guide | null;
}
