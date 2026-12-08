import { describe, expectTypeOf, test } from "vitest";
import * as ffmpegArgs from "./ffmpeg-args";
import * as guide from "./guide";
import * as core from "./index";
import * as lineup from "./lineup";
import * as sessions from "./sessions";
import type {
  FfmpegArgsCore,
  GuideCore,
  LineupCore,
  SessionsCore,
  TunersCore,
} from "./state";
import * as tuners from "./tuners";

// These stay true once tickets 11 to 15 have replaced the stubs: a module may
// export more than its interface, never less and never a different signature.
describe("each module satisfies its interface", () => {
  test("lineup.ts", () => {
    expectTypeOf(lineup).toExtend<LineupCore>();
  });

  test("tuners.ts", () => {
    expectTypeOf(tuners).toExtend<TunersCore>();
  });

  test("sessions.ts", () => {
    expectTypeOf(sessions).toExtend<SessionsCore>();
  });

  test("ffmpeg-args.ts", () => {
    expectTypeOf(ffmpegArgs).toExtend<FfmpegArgsCore>();
  });

  test("guide.ts", () => {
    expectTypeOf(guide).toExtend<GuideCore>();
  });

  test("index.ts exports every module's functions", () => {
    expectTypeOf(core).toExtend<
      LineupCore & TunersCore & SessionsCore & FfmpegArgsCore & GuideCore
    >();
  });
});
