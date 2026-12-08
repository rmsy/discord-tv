// Stub left by ticket 10. Ticket 17 fills this folder and keeps these exports.
// It adds what starts a channel's ffmpeg, says when its picture is ready and
// stops it again.
import type { Config } from "../config";
import type { Device } from "../device";
import type { Logger, Runtime } from "../runtime";

export interface TranscoderDeps {
  config: Config;
  runtime: Runtime;
  log: Logger;
  device: Device;
}

export interface Transcoder {
  /**
   * Stops every channel as the server stops, and leaves no ffmpeg process
   * and no HLS folder behind. Safe to call when nothing was ever started.
   */
  stop: () => Promise<void>;
}

export type CreateTranscoder = (deps: TranscoderDeps) => Transcoder;

export const createTranscoder: CreateTranscoder = () => ({
  // Not implemented: ticket 17 fills server/transcode/. Until then nothing
  // is ever running, so there is nothing to stop.
  stop: () => Promise.resolve(),
});
