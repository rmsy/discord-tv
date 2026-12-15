import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import {
  createVideoEngine,
  type EngineState,
  type VideoEngine,
} from "./engine";
import type { VideoError } from "./errors";
import { Picture } from "./Picture";

export interface UseVideoEngineOptions {
  /** `homeServerUrl` from the site's `/config`. */
  homeServerUrl: string;
  /** From the link or the browser. Null when neither has one. */
  passcode: string | null;
  /** What goes full screen with the picture. The whole page unless given. */
  container?: RefObject<Element | null>;
  /** The picture stopped and will not come back by itself. */
  onError?: (error: VideoError) => void;
}

export interface UsedVideoEngine {
  engine: VideoEngine;
  state: EngineState;
  /** The picture and its caption, for `PlayerScreen`'s video slot. */
  picture: ReactNode;
}

/**
 * One engine for as long as the page is open, its state as React state, and
 * the picture to put on the page. The engine plays in whichever video
 * element the picture renders, so the picture may be taken off the page and
 * put back, as when a phone is turned.
 */
export function useVideoEngine({
  homeServerUrl,
  passcode,
  container,
  onError,
}: UseVideoEngineOptions): UsedVideoEngine {
  const engine = useMemo(
    () =>
      createVideoEngine({
        homeServerUrl,
        passcode,
        container: container && (() => container.current),
      }),
    [homeServerUrl, passcode, container],
  );
  const subscribe = useCallback(
    (listener: () => void) => engine.on("change", listener),
    [engine],
  );
  const state = useSyncExternalStore(subscribe, engine.getState);

  const report = useEffectEvent((error: VideoError) => onError?.(error));
  useEffect(() => engine.on("error", report), [engine]);

  return {
    engine,
    state,
    picture: (
      <Picture videoRef={engine.attach} captionLine={state.captionLine} />
    ),
  };
}
