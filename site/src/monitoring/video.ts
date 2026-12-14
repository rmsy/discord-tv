import * as Sentry from "@sentry/react";
import type { ErrorData } from "hls.js";
import type { VideoErrorKind } from "../video/errors";

/**
 * Which of the video engine's fatal errors are a fault to look into. Not
 * `unreachable`, the home server being off, nor `unauthorized`, a wrong
 * passcode: both are normal, and the page says so.
 */
const REPORTED: Record<VideoErrorKind, boolean> = {
  media: true,
  ended: true,
  unreachable: false,
  unauthorized: false,
};

/**
 * What this page has reported already. The page asks again for a channel
 * whose picture stopped, and again on every tune, so one browser that cannot
 * play the stream, or one channel that keeps ending, would otherwise send
 * the same report each time.
 */
const sent = new Set<string>();

/**
 * Reports a picture the video engine gave up on, as one Sentry issue per
 * kind, once per page for each kind and each thing hls.js said. A no-op
 * where monitoring did not start: the SDK has no client.
 *
 * @param hls What hls.js said, when hls.js is what gave up. Only its name
 *   for the error, such as `bufferAppendError`, and the home server's status
 *   go out, never an address.
 */
export function reportVideoError(
  kind: VideoErrorKind,
  hls?: Pick<ErrorData, "details" | "response">,
): void {
  const details = hls?.details;
  const status = hls?.response?.code;
  const key = `${kind} ${details} ${status}`;
  if (!REPORTED[kind] || sent.has(key)) return;
  sent.add(key);
  const error = new Error(kind);
  error.name = "VideoError";
  Sentry.captureException(error, {
    fingerprint: ["video-error", kind],
    tags: {
      "video.error": kind,
      ...(details && { "video.details": details }),
      ...(status !== undefined && { "video.status": status }),
    },
  });
}
