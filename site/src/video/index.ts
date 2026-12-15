// Everything about playing the stream. Only `site/src/pages/` imports this.
//
// A page calls `useVideoEngine`, puts its `picture` in `PlayerScreen`'s video
// slot, hands a watch answer to `engine.load` and each heartbeat answer to
// `engine.setClock`, and draws its controls from `state`.
export {
  createVideoEngine,
  type ClockReading,
  type EngineEvents,
  type EngineState,
  type Heard,
  type Playback,
  type StreamSource,
  type VideoEngine,
  type VideoEngineOptions,
} from "./engine";
export type { VideoError } from "./errors";
export { Picture, type PictureProps } from "./Picture";
export {
  useVideoEngine,
  type UsedVideoEngine,
  type UseVideoEngineOptions,
} from "./useVideoEngine";
