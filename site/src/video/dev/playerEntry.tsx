import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createVideoEngine, type VideoEngine, type VideoError } from "..";
import {
  createHomeServerClient,
  passcodeFromLink,
  startHeartbeat,
} from "../../api";
// The font, the tokens and the page defaults.
import "../../ui";
import { EnginePlayer } from "./EnginePlayer";

// Development only: the engine playing a real stream, at
// /src/video/dev/player.html?server=…&passcode=…&channel=…. See README.md.
declare global {
  interface Window {
    videoEngine?: VideoEngine;
    videoErrors?: VideoError[];
  }
}

const container = document.getElementById("root");
if (!container) throw new Error("player.html has no #root element");
const root = createRoot(container);

const asked = new URLSearchParams(location.search);
const homeServerUrl = asked.get("server") ?? "http://localhost:8080";
const passcode = passcodeFromLink(location) ?? "";

const engine = createVideoEngine({ passcode });
const errors: VideoError[] = [];
window.videoEngine = engine;
window.videoErrors = errors;

function draw(status: string) {
  root.render(
    <StrictMode>
      <EnginePlayer engine={engine} status={status} errors={[...errors]} />
    </StrictMode>,
  );
}

async function watch() {
  const client = createHomeServerClient({ homeServerUrl, passcode });
  let channel = asked.get("channel");
  if (channel === null) {
    const listed = await client.channels();
    if (!listed.ok) return draw(`no channels: ${listed.failure.kind}`);
    channel = listed.value.channels[0]?.number ?? null;
    if (channel === null) return draw("the server lists no channels");
  }

  draw(`tuning ${channel}`);
  const answer = await client.watch({ channel });
  if (!answer.ok) return draw(`no picture: ${answer.failure.kind}`);
  const { sessionId, playlistPath, heartbeatIntervalMs } = answer.value;

  const heartbeat = startHeartbeat({
    client,
    sessionId,
    intervalMs: heartbeatIntervalMs,
    onAnswer: engine.setClock,
    onSessionEnded: (why) => draw(`session ${why}`),
  });
  addEventListener("pagehide", () => client.leaveOnClose(sessionId));
  engine.onError((error) => {
    errors.push(error);
    heartbeat.stop();
    draw(`stopped on ${channel}`);
  });
  engine.load({ ...answer.value, url: homeServerUrl + playlistPath });
  draw(`watching ${channel}`);
}

draw("starting");
void watch();
