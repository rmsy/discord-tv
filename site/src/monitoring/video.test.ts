import * as Sentry from "@sentry/react";
import { ErrorDetails } from "hls.js";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@sentry/react", async (importOriginal) => ({
  ...(await importOriginal<typeof Sentry>()),
  captureException: vi.fn(),
}));

// A fresh page each time: each remembers what it reported.
let reportVideoError: typeof import("./video").reportVideoError;

beforeEach(async () => {
  vi.mocked(Sentry.captureException).mockClear();
  vi.resetModules();
  ({ reportVideoError } = await import("./video"));
});

const reported = () =>
  vi.mocked(Sentry.captureException).mock.calls.map(([error, hint]) => ({
    error: String(error),
    hint,
  }));

const said = (details: ErrorDetails, code?: number) => ({
  details,
  response: code === undefined ? undefined : { url: "", code },
});

test.each(["media", "ended"] as const)(
  "a %s error is one issue for its kind, with what hls.js said",
  (kind) => {
    reportVideoError(kind, said(ErrorDetails.LEVEL_LOAD_ERROR, 404));
    expect(reported()).toEqual([
      {
        error: `VideoError: ${kind}`,
        hint: {
          fingerprint: ["video-error", kind],
          tags: {
            "video.error": kind,
            "video.details": ErrorDetails.LEVEL_LOAD_ERROR,
            "video.status": 404,
          },
        },
      },
    ]);
  },
);

test("an error hls.js said nothing about has only its kind", () => {
  reportVideoError("ended");
  reportVideoError("media", said(ErrorDetails.BUFFER_APPEND_ERROR));
  expect(reported().map(({ hint }) => hint)).toEqual([
    { fingerprint: ["video-error", "ended"], tags: { "video.error": "ended" } },
    {
      fingerprint: ["video-error", "media"],
      tags: {
        "video.error": "media",
        "video.details": ErrorDetails.BUFFER_APPEND_ERROR,
      },
    },
  ]);
});

test.each(["unreachable", "unauthorized"] as const)(
  "an %s error is the viewer's to see, not Sentry's",
  (kind) => {
    reportVideoError(kind, said(ErrorDetails.FRAG_LOAD_ERROR, 401));
    expect(reported()).toEqual([]);
  },
);

test("the same error again is not reported again by the same page", () => {
  reportVideoError("media");
  reportVideoError("media");
  reportVideoError("ended", said(ErrorDetails.LEVEL_LOAD_ERROR, 404));
  reportVideoError("ended", said(ErrorDetails.LEVEL_LOAD_ERROR, 404));
  expect(reported()).toHaveLength(2);

  // Something else hls.js said, or another status, is news.
  reportVideoError("ended", said(ErrorDetails.FRAG_LOAD_ERROR, 404));
  reportVideoError("ended", said(ErrorDetails.LEVEL_LOAD_ERROR, 410));
  reportVideoError("ended");
  expect(reported()).toHaveLength(5);
});
