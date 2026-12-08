import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The font, the tokens and the page defaults.
import "../ui";
import "./scene.css";
import { ScenePage } from "./ScenePage";

// Development only: one scene filling the window, at
// /src/dev/scene.html?scene=playing. Add &touch for a touch screen. The
// gallery shows this page in each frame.
const root = document.getElementById("root");
if (!root) throw new Error("scene.html has no #root element");

const asked = new URLSearchParams(location.search);

createRoot(root).render(
  <StrictMode>
    <ScenePage name={asked.get("scene")} touch={asked.has("touch")} />
  </StrictMode>,
);
