import { ErrorDetails, ErrorTypes, type ErrorData } from "hls.js";
import { expect, test } from "vitest";
import { videoErrorFrom } from "./errors";

/** An hls.js error, as far as the mapping reads it. */
function error(
  type: ErrorTypes,
  details: ErrorDetails,
  fatal: boolean,
  status?: number,
): ErrorData {
  return {
    type,
    details,
    fatal,
    error: new Error(details),
    response: status === undefined ? undefined : { url: "", code: status },
  };
}

const network = (details: ErrorDetails, fatal: boolean, status?: number) =>
  error(ErrorTypes.NETWORK_ERROR, details, fatal, status);

test("a 401 is private whether or not hls.js has given up", () => {
  for (const fatal of [false, true]) {
    expect(
      videoErrorFrom(network(ErrorDetails.MANIFEST_LOAD_ERROR, fatal, 401)),
    ).toEqual({ kind: "private" });
    expect(
      videoErrorFrom(network(ErrorDetails.FRAG_LOAD_ERROR, fatal, 401)),
    ).toEqual({ kind: "private" });
  }
});

test("nothing is reported while hls.js is still trying", () => {
  expect(
    videoErrorFrom(network(ErrorDetails.FRAG_LOAD_ERROR, false, 0)),
  ).toBeNull();
  expect(
    videoErrorFrom(network(ErrorDetails.LEVEL_LOAD_ERROR, false, 404)),
  ).toBeNull();
  expect(
    videoErrorFrom(
      error(ErrorTypes.MEDIA_ERROR, ErrorDetails.BUFFER_STALLED_ERROR, false),
    ),
  ).toBeNull();
});

test("a playlist or segment that is gone means the stream ended", () => {
  expect(
    videoErrorFrom(network(ErrorDetails.LEVEL_LOAD_ERROR, true, 404)),
  ).toEqual({ kind: "ended" });
  expect(
    videoErrorFrom(network(ErrorDetails.FRAG_LOAD_ERROR, true, 404)),
  ).toEqual({ kind: "ended" });
  expect(
    videoErrorFrom(network(ErrorDetails.AUDIO_TRACK_LOAD_ERROR, true, 410)),
  ).toEqual({ kind: "ended" });
});

test("no answer, a late answer or a broken answer is offline", () => {
  expect(
    videoErrorFrom(network(ErrorDetails.MANIFEST_LOAD_ERROR, true, 0)),
  ).toEqual({ kind: "offline" });
  expect(videoErrorFrom(network(ErrorDetails.FRAG_LOAD_TIMEOUT, true))).toEqual(
    { kind: "offline" },
  );
  expect(
    videoErrorFrom(network(ErrorDetails.LEVEL_LOAD_ERROR, true, 502)),
  ).toEqual({ kind: "offline" });
  expect(
    videoErrorFrom(network(ErrorDetails.MANIFEST_PARSING_ERROR, true)),
  ).toEqual({ kind: "offline" });
});

test("anything else hls.js cannot get past is a media error", () => {
  expect(
    videoErrorFrom(
      error(ErrorTypes.MEDIA_ERROR, ErrorDetails.BUFFER_APPEND_ERROR, true),
    ),
  ).toEqual({ kind: "media" });
  expect(
    videoErrorFrom(
      error(
        ErrorTypes.MEDIA_ERROR,
        ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR,
        true,
      ),
    ),
  ).toEqual({ kind: "media" });
  expect(
    videoErrorFrom(
      error(ErrorTypes.MUX_ERROR, ErrorDetails.REMUX_ALLOC_ERROR, true),
    ),
  ).toEqual({ kind: "media" });
  expect(
    videoErrorFrom(
      error(ErrorTypes.OTHER_ERROR, ErrorDetails.INTERNAL_EXCEPTION, true),
    ),
  ).toEqual({ kind: "media" });
});
