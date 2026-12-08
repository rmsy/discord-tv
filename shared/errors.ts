import { z } from "zod";
import { channelNumberSchema } from "./channels";

/**
 * The ways `POST /watch` fails that the viewer is shown (T3, T7). The device
 * tells these apart, and the site has a screen for each.
 */
export const tuneFailureSchema = z.discriminatedUnion("error", [
  /** Every tuner is in use and the channel asked for is not already on. */
  z.object({
    error: z.literal("all_tuners_busy"),
    /** The channels that are on and can be joined instead. */
    joinable: z.array(channelNumberSchema),
  }),
  /** The channel has no signal right now. */
  z.object({ error: z.literal("no_signal") }),
  /** The channel could not be tuned, or its stream stopped before a picture. */
  z.object({ error: z.literal("tune_failed") }),
]);
export type TuneFailure = z.infer<typeof tuneFailureSchema>;

/**
 * What every route answers when it fails: JSON with one code, sent with the
 * status in `errorStatus`. It never carries a message for the viewer or
 * anything from the request. The words shown for each code are the site's.
 */
export const errorResponseSchema = z.discriminatedUnion("error", [
  /** The passcode is missing or wrong. Every refusal has this one shape. */
  z.object({ error: z.literal("unauthorized") }),
  /** The request does not match the contract. */
  z.object({ error: z.literal("bad_request") }),
  /** No channel a friend can watch has that number. */
  z.object({ error: z.literal("unknown_channel") }),
  /**
   * The server no longer has that session. If the last `stillWatching.stopsAt`
   * the page was given has passed, the viewer did not answer "Still
   * watching?" and the page stays stopped. Otherwise heartbeats were missed
   * or the server restarted, and the page asks to watch again.
   */
  z.object({ error: z.literal("unknown_session") }),
  tuneFailureSchema,
  /** Anything else that went wrong on the server. */
  z.object({ error: z.literal("server_error") }),
]);
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type ErrorCode = ErrorResponse["error"];

/** The HTTP status each code is sent with. */
export const errorStatus = {
  unauthorized: 401,
  bad_request: 400,
  unknown_channel: 404,
  unknown_session: 404,
  all_tuners_busy: 409,
  no_signal: 502,
  tune_failed: 502,
  server_error: 500,
} as const satisfies Record<ErrorCode, number>;
