import { z } from "zod";
import { channelNumberSchema, timestampSchema } from "./channels";

/**
 * All the server knows about a viewer: a random id it made up when the page
 * first asked to watch (A5). It names no person, browser or address.
 */
export const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
export type SessionId = z.infer<typeof sessionIdSchema>;

/**
 * `POST /watch`: watch a channel. Start and join are this one request, and the
 * server decides which it is.
 *
 * Without `sessionId` the server starts a session. With one, the viewer
 * changes channel: the session moves once the new channel is ready, and stays
 * on the channel it was on if the request fails. An id the server no longer
 * knows starts a new session.
 */
export const watchRequestSchema = z.object({
  channel: channelNumberSchema,
  sessionId: sessionIdSchema.optional(),
  /**
   * Sent when the page asks again by itself for a channel that stopped.
   * Choosing a channel starts the idle time (T6) again, and this does not:
   * it is not the viewer's doing.
   */
  retry: z
    .object({
      /**
       * How long, from when the page sends this, until "Still watching?"
       * shows, by the last `stillWatching` it was given. Negative once it
       * is showing. The server keeps its own moments instead if it still
       * has the session, and never sets them later than a choice would.
       */
      asksInMs: z.number().int(),
    })
    .optional(),
});
export type WatchRequest = z.infer<typeof watchRequestSchema>;

/** What sync needs (T5): the server's clock and where to hold playback. */
const playbackClockShape = {
  /** The server's clock when it wrote this answer. */
  serverTime: timestampSchema,
  /**
   * How far behind `serverTime` every viewer plays, measured against the
   * timestamps in the playlist.
   */
  targetDelayMs: z.number().int().positive(),
};

/**
 * The answer comes when the picture is ready to play. Until then the request
 * stays open, and a failure is an `ErrorResponse`.
 */
export const watchResponseSchema = z.object({
  sessionId: sessionIdSchema,
  channel: channelNumberSchema,
  /** True when the channel was already on for someone else. */
  joined: z.boolean(),
  /** Where the stream's playlist is on the home server, such as "/hls/7.1/index.m3u8". */
  playlistPath: z.string().startsWith("/hls/"),
  /** How often the page sends a heartbeat while the channel is open. */
  heartbeatIntervalMs: z.number().int().positive(),
  ...playbackClockShape,
});
export type WatchResponse = z.infer<typeof watchResponseSchema>;

/**
 * `POST /watch/heartbeat`: sent every `heartbeatIntervalMs` while a channel is
 * open. A session that stops sending them is dropped.
 */
export const heartbeatRequestSchema = z.object({
  sessionId: sessionIdSchema,
  /**
   * How the page reports interaction for the idle rule (T6): true when the
   * viewer has pressed a key, clicked, tapped or moved the pointer since the
   * last heartbeat the server answered. While "Still watching?" is showing,
   * only "Keep watching" counts, and it is a heartbeat sent at once with
   * `interacted: true`.
   */
  interacted: z.boolean(),
});
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;

/**
 * How the "Still watching?" grace is signalled (T6, D9): two moments on the
 * same clock as `serverTime`, which hold for as long as the viewer does not
 * interact. A heartbeat with `interacted: true` moves both forward.
 */
export const stillWatchingSchema = z
  .object({
    /** When the page shows "Still watching?": the idle time, 2 hours. */
    asksAt: timestampSchema,
    /**
     * When the stream stops if the viewer has not answered: 60 seconds
     * later. The server drops the session then, and a heartbeat after it
     * answers `unknown_session`.
     */
    stopsAt: timestampSchema,
  })
  .refine((moments) => moments.stopsAt > moments.asksAt, {
    path: ["stopsAt"],
    error: "The stream stops after the viewer is asked.",
  });
export type StillWatching = z.infer<typeof stillWatchingSchema>;

export const heartbeatResponseSchema = z.object({
  ...playbackClockShape,
  stillWatching: stillWatchingSchema,
});
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;

/**
 * `POST /watch/leave`: the viewer closed the page or chose "Stop". The answer
 * is 204 with no body, for a session the server no longer knows too.
 */
export const leaveRequestSchema = z.object({
  sessionId: sessionIdSchema,
});
export type LeaveRequest = z.infer<typeof leaveRequestSchema>;
