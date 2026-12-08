import { useSyncExternalStore } from "react";
import type { VideoEngine, VideoState } from "./engine";

/** The engine's state, drawn again whenever it changes. */
export function useVideoState(engine: VideoEngine): VideoState {
  return useSyncExternalStore(engine.state.subscribe, engine.state.get);
}
