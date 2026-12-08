import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The font, the tokens and the page defaults.
import "../ui";
import { Gallery } from "./Gallery";
import { isSceneName } from "./sceneList";

// Development only: `pnpm dev`, then open /src/dev/gallery.html. The built
// site has one page, index.html, and never includes this one.
const root = document.getElementById("root");
if (!root) throw new Error("gallery.html has no #root element");

const scene = new URLSearchParams(location.search).get("scene");

createRoot(root).render(
  <StrictMode>
    <Gallery initial={isSceneName(scene) ? scene : undefined} />
  </StrictMode>,
);
