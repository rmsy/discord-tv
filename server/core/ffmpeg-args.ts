// Stub left by ticket 6. Ticket 14 fills this file and keeps these exports.
import type { FfmpegArgsCore } from "./state";

const notImplemented = (): never => {
  throw new Error(
    "not implemented: ticket 14 fills server/core/ffmpeg-args.ts",
  );
};

export const ffmpegArgs: FfmpegArgsCore["ffmpegArgs"] = notImplemented;
