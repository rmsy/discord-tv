// Everything about playing the stream. Only `site/src/pages/` imports this.
//
// A page makes one engine for as long as it is open, puts `<Picture>` in
// `PlayerScreen`'s `video` slot, calls `load` with each answer to a watch
// request and `setClock` with each answer to a heartbeat, and listens with
// `onError`. The engine shows nothing but the picture and its captions.
export {
  createVideoEngine,
  type CaptionsOnScreen,
  type ClockTiming,
  type PlaybackClock,
  type VideoEngine,
  type VideoEngineOptions,
  type VideoSource,
  type VideoState,
} from "./engine";
export type { VideoError, VideoErrorKind } from "./errors";
export { CaptionBox, Picture, type PictureProps } from "./Picture";
export type { Readable } from "./store";
export { useVideoState } from "./useVideoState";
