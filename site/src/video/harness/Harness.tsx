// The engine on a page of its own, for the browser test in
// e2e/video-engine.spec.ts. It is never part of the site.
//
// The address says what to play:
//   ?server=<home server>&playlist=/hls/…&passcode=…&target=<ms behind live>
import { useEffect, useState } from "react";
import "../../ui";
import { useVideoEngine, type VideoEngine, type VideoError } from "..";

declare global {
  interface Window {
    /** What the test drives and reads. */
    harness?: { engine: VideoEngine; errors: VideoError[] };
  }
}

const params = new URLSearchParams(location.search);
const homeServerUrl = params.get("server") ?? "";
const playlistPath = params.get("playlist") ?? "";
const targetDelayMs = Number(params.get("target") ?? 8000);
const errors: VideoError[] = [];

export function Harness() {
  const [shown, setShown] = useState(true);
  const { engine, state, picture } = useVideoEngine({
    homeServerUrl,
    passcode: params.get("passcode"),
    onError: (error) => errors.push(error),
  });

  useEffect(() => {
    window.harness = { engine, errors };
    // The test's stream comes from this machine, so its clock is this one.
    engine.load({ playlistPath, serverTime: Date.now(), targetDelayMs });
    return () => engine.stop();
  }, [engine]);

  return (
    <main>
      <div style={{ width: 960, height: 540 }}>{shown && picture}</div>
      {/* Sound, full screen and picture in picture need a real click. */}
      <p>
        <button onClick={() => engine.setMuted(!state.muted)}>
          {state.muted ? "Unmute" : "Mute"}
        </button>
        <button onClick={() => void engine.setFullScreen(!state.fullScreen)}>
          Full screen
        </button>
        <button
          onClick={() =>
            void engine.setPictureInPicture(!state.pictureInPicture)
          }
        >
          Picture in picture
        </button>
        <button onClick={() => setShown(!shown)}>
          {shown ? "Take the picture away" : "Put the picture back"}
        </button>
      </p>
      <pre>{JSON.stringify(state, null, 2)}</pre>
    </main>
  );
}
