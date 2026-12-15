import { ErrorTypes, type ErrorData } from "hls.js";

/**
 * Why the picture stopped. The kinds match the client's `Failure`, so the
 * page shows the same screen whichever of the two reports it.
 */
export type VideoError =
  /** Unauthorized: the home server refused the passcode (A3). */
  | { kind: "private" }
  /** The home server cannot be reached (A4). */
  | { kind: "offline" }
  /** The stream ended: the channel is no longer on. */
  | { kind: "ended" }
  /** A media error: this browser cannot play the picture. */
  | { kind: "media" };

/**
 * The error an hls.js error amounts to, or null while hls.js is still
 * dealing with it by itself.
 */
export function videoErrorFrom(data: ErrorData): VideoError | null {
  const status = data.response?.code;
  // A refusal ends it at once: no retry can change the answer.
  if (status === 401) return { kind: "private" };
  if (!data.fatal) return null;
  if (data.type !== ErrorTypes.NETWORK_ERROR) return { kind: "media" };
  // The server deletes a channel's playlist and segments when it stops.
  if (status === 404 || status === 410) return { kind: "ended" };
  // No answer, no answer in time, or an answer that is not a stream.
  return { kind: "offline" };
}
