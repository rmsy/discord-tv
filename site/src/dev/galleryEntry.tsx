import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The font, the tokens and the page defaults.
import "../ui";
import { SceneGallery } from "./SceneGallery";
import { isPresentationName, isSceneName } from "./sceneList";

// Development only: `pnpm dev`, then open /src/dev/gallery.html. The built
// site has one page, index.html, and never includes this one.
const root = document.getElementById("root");
if (!root) throw new Error("gallery.html has no #root element");

const asked = new URLSearchParams(location.search);
const scene = asked.get("scene");
const picture = asked.get("picture");

createRoot(root).render(
  <StrictMode>
    <SceneGallery
      initial={isSceneName(scene) ? scene : undefined}
      initialPicture={isPresentationName(picture) ? picture : undefined}
    />
  </StrictMode>,
);
