import { scenes } from "@discord-tv/shared/fixtures";
import { useLayout, useTouch } from "../App";
import { isSceneName, presentations, type PresentationName } from "./sceneList";
import { SceneView } from "./SceneView";

export interface ScenePageProps {
  /** The scene the address names. */
  name: string | null;
  /** Take the window for a touch screen, as the gallery's phone frames ask. */
  touch?: boolean;
  /** What the browser is doing with the picture, as the address says. */
  picture?: PresentationName;
}

/**
 * One scene filling the window, in the layout the rule in `App.tsx` gives a
 * window of that size. The gallery shows this page in each of its frames.
 */
export function ScenePage({
  name,
  touch: asked = false,
  picture = "inThePage",
}: ScenePageProps) {
  const real = useTouch();
  const touch = asked || real;
  const layout = useLayout(touch);
  if (!isSceneName(name)) {
    return (
      <p>
        There is no scene called {name ?? "nothing"}.{" "}
        <a href="gallery.html">See every scene</a>
      </p>
    );
  }
  return (
    <SceneView
      scene={scenes[name]}
      layout={layout}
      touch={touch}
      presentation={presentations[picture].presentation}
      paused={"paused" in presentations[picture]}
    />
  );
}
