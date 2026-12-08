import { errorStatus } from "@discord-tv/shared";
import { ErrorDetails, ErrorTypes, type ErrorData } from "hls.js";

/**
 * Why the picture stopped. The engine says which and shows nothing: the
 * page decides what the viewer sees.
 *
 * - `unauthorized`: the home server refused the passcode.
 * - `unreachable`: the home server did not answer.
 * - `ended`: the home server answers, and the stream is no longer there.
 * - `media`: the stream arrived and the browser cannot play it.
 */
export type VideoErrorKind = "unauthorized" | "unreachable" | "ended" | "media";

export interface VideoError {
  kind: VideoErrorKind;
}

/** What goes wrong in the decoder or on the way into it, once a stream is playing. */
const DECODER_ERRORS: ReadonlySet<string> = new Set([
  ErrorDetails.BUFFER_STALLED_ERROR,
  ErrorDetails.BUFFER_APPEND_ERROR,
  ErrorDetails.BUFFER_APPENDING_ERROR,
  ErrorDetails.FRAG_PARSING_ERROR,
  ErrorDetails.MEDIA_SOURCE_REQUIRES_RESET,
]);

/**
 * Whether restarting the decoder can get past an error. It cannot when the
 * playlist itself is what the browser cannot play, and hls.js would not
 * report that a second time.
 */
export const restartMayHelp = (data: ErrorData): boolean =>
  data.type === ErrorTypes.MEDIA_ERROR && DECODER_ERRORS.has(data.details);

/**
 * What an hls.js error means for the viewer, or null when it means nothing
 * yet: hls.js is still trying.
 */
export function videoErrorOf(data: ErrorData): VideoErrorKind | null {
  const status = data.response?.code;
  // Trying again cannot help, so this does not wait for hls.js to give up.
  if (status === errorStatus.unauthorized) return "unauthorized";
  if (!data.fatal) return null;
  if (data.type !== ErrorTypes.NETWORK_ERROR) return "media";
  // Any other refusal: the channel has stopped, and its files went with it.
  if (status !== undefined && status >= 400 && status < 500) return "ended";
  // No answer, no answer in time, or the server failing.
  return "unreachable";
}
