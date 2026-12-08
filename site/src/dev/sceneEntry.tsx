import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The font, the tokens and the page defaults.
import "../ui";
import "./scene.css";
import { ScenePage } from "./ScenePage";
import { isPresentationName } from "./sceneList";

// Development only: one scene filling the window, at
// /src/dev/scene.html?scene=playing. Add &touch for a touch screen, and
// &picture=fullScreen for what the browser is doing with the picture (see
// `presentations`). The gallery shows this page in each frame.
const root = document.getElementById("root");
if (!root) throw new Error("scene.html has no #root element");

const asked = new URLSearchParams(location.search);
const picture = asked.get("picture");

createRoot(root).render(
  <StrictMode>
    <ScenePage
      name={asked.get("scene")}
      touch={asked.has("touch")}
      picture={isPresentationName(picture) ? picture : undefined}
    />
  </StrictMode>,
);
