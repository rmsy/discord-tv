import { ErrorDetails, ErrorTypes } from "hls.js";
import { expect, test } from "vitest";
import { restartMayHelp, videoErrorOf } from "./errors";
import { hlsError } from "./testing";

test("a refused passcode is unauthorized at once, before hls.js gives up", () => {
  for (const fatal of [true, false]) {
    expect(
      videoErrorOf(hlsError(ErrorTypes.NETWORK_ERROR, { fatal, status: 401 })),
    ).toBe("unauthorized");
  }
});

test("an error hls.js is still working on means nothing yet", () => {
  for (const type of Object.values(ErrorTypes)) {
    expect(videoErrorOf(hlsError(type, { fatal: false }))).toBeNull();
    expect(videoErrorOf(hlsError(type, { fatal: false, status: 404 }))).toBe(
      null,
    );
  }
});

test("files that are no longer there mean the stream ended", () => {
  for (const status of [404, 400, 410]) {
    expect(videoErrorOf(hlsError(ErrorTypes.NETWORK_ERROR, { status }))).toBe(
      "ended",
    );
  }
});

test("no answer, or a failing server, is unreachable", () => {
  for (const status of [undefined, 0, 500, 502, 503]) {
    expect(videoErrorOf(hlsError(ErrorTypes.NETWORK_ERROR, { status }))).toBe(
      "unreachable",
    );
  }
});

test("anything else that stops the picture is a media error", () => {
  for (const type of [
    ErrorTypes.MEDIA_ERROR,
    ErrorTypes.MUX_ERROR,
    ErrorTypes.KEY_SYSTEM_ERROR,
    ErrorTypes.OTHER_ERROR,
  ]) {
    expect(videoErrorOf(hlsError(type))).toBe("media");
  }
});

test("a restart may help what goes wrong in the decoder, and nothing else", () => {
  const media = (details: ErrorDetails) =>
    restartMayHelp(hlsError(ErrorTypes.MEDIA_ERROR, { details }));
  expect(media(ErrorDetails.BUFFER_STALLED_ERROR)).toBe(true);
  expect(media(ErrorDetails.FRAG_PARSING_ERROR)).toBe(true);
  expect(media(ErrorDetails.MEDIA_SOURCE_REQUIRES_RESET)).toBe(true);
  // The playlist is what cannot be played, and hls.js says so only once.
  expect(media(ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR)).toBe(false);
  expect(media(ErrorDetails.AUDIO_TRACK_LOAD_ERROR)).toBe(false);
  expect(
    restartMayHelp(
      hlsError(ErrorTypes.NETWORK_ERROR, {
        details: ErrorDetails.FRAG_PARSING_ERROR,
      }),
    ),
  ).toBe(false);
});
