import { useEffect, useState } from "react";
import type { VideoEngine, VideoError } from "..";
import { Picture, useVideoState } from "..";
import styles from "./EnginePlayer.module.css";

export interface EnginePlayerProps {
  engine: VideoEngine;
  /** What the page is doing about the home server, in a few words. */
  status: string;
  errors: readonly VideoError[];
}

/** The picture, and a plain button for everything the engine can be asked. */
export function EnginePlayer({ engine, status, errors }: EnginePlayerProps) {
  const state = useVideoState(engine);
  const delay = useDelay(engine);
  const tracks = state.stream?.tracks;

  return (
    <div className={styles.page}>
      <Picture engine={engine} />
      <div className={styles.controls}>
        <span>
          {status}, {state.playback}
          {delay !== null && `, ${(delay / 1000).toFixed(1)} s behind`}
          {errors.map(({ kind }) => `, ${kind}`).join("")}
        </span>
        {state.playback === "paused" && (
          <button type="button" onClick={engine.resume}>
            Play
          </button>
        )}
        <button type="button" onClick={() => engine.setMuted(!state.muted)}>
          {state.muted ? "Unmute" : "Mute"}
        </button>
        <label>
          Volume{" "}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={state.volume}
            onChange={(event) => engine.setVolume(Number(event.target.value))}
          />
        </label>
        <span>Captions</span>
        <button
          type="button"
          aria-pressed={state.captionTrack === null}
          onClick={() => engine.setCaptionTrack(null)}
        >
          Off
        </button>
        {tracks?.captions.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={state.captionTrack === id}
            onClick={() => engine.setCaptionTrack(id)}
          >
            {label}
          </button>
        ))}
        <span>Audio</span>
        {tracks?.audio.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={state.stream?.audioTrack === id}
            onClick={() => engine.setAudioTrack(id)}
          >
            {label}
          </button>
        ))}
        {state.canPictureInPicture && (
          <button
            type="button"
            aria-pressed={state.pictureInPicture}
            onClick={engine.togglePictureInPicture}
          >
            Picture in picture
          </button>
        )}
        {state.canFullScreen && (
          <button
            type="button"
            aria-pressed={state.fullScreen}
            onClick={engine.toggleFullScreen}
          >
            Full screen
          </button>
        )}
      </div>
    </div>
  );
}

/** How far behind the server's clock the picture is, read once a second. */
function useDelay(engine: VideoEngine): number | null {
  const [delay, setDelay] = useState<number | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setDelay(engine.delayMs()), 1000);
    return () => clearInterval(timer);
  }, [engine]);
  return delay;
}
