import { scenes } from "@discord-tv/shared/fixtures";
import { useState, type MouseEvent } from "react";
import { frames } from "./frames";
import styles from "./SceneGallery.module.css";
import {
  isPresentationName,
  presentations,
  sceneNames,
  sceneUrl,
  type PresentationName,
  type SceneName,
} from "./sceneList";

export interface SceneGalleryProps {
  /** The scene to open on. */
  initial?: SceneName;
  /** What the browser is doing with the picture, to open on. */
  initialPicture?: PresentationName;
}

/**
 * Every fixture scene, one at a time, in a desktop frame, two phone frames
 * and a small desktop window. Each frame is a page of its own, so a screen
 * is laid out exactly as it would be in a window of that size.
 */
export function SceneGallery({
  initial = "playing",
  initialPicture = "inThePage",
}: SceneGalleryProps) {
  const [selected, setSelected] = useState(initial);
  const [picture, setPicture] = useState(initialPicture);
  const scene = scenes[selected];
  /** The gallery's own address for a scene, keeping the picture chosen. */
  const query = (name: SceneName, shown = picture) =>
    `?scene=${name}${shown === "inThePage" ? "" : `&picture=${shown}`}`;

  function select(event: MouseEvent, name: SceneName) {
    // A press with a modifier key opens the link the browser's own way.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    setSelected(name);
    history.replaceState(null, "", query(name));
  }

  function show(shown: PresentationName) {
    setPicture(shown);
    history.replaceState(null, "", query(selected, shown));
  }

  return (
    <div className={styles.gallery}>
      <nav className={styles.scenes} aria-label="Scenes">
        <ol>
          {sceneNames.map((name) => (
            <li key={name}>
              <a
                href={query(name)}
                aria-current={name === selected ? "page" : undefined}
                onClick={(event) => select(event, name)}
              >
                {scenes[name].title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <main className={styles.selected}>
        <h1>{scene.title}</h1>
        <p className={styles.source}>
          {scene.design.length > 0
            ? `Drawn in design/ as ${scene.design.join(", ")}`
            : "Not drawn in design/"}
          {". "}
          <a href={sceneUrl(selected, false, picture)}>Open it by itself</a>
        </p>
        <label className={styles.picture}>
          The picture{" "}
          <select
            value={picture}
            onChange={({ target: { value } }) =>
              show(isPresentationName(value) ? value : "inThePage")
            }
          >
            {Object.entries(presentations).map(([name, { title }]) => (
              <option key={name} value={name}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.frames}>
          {frames.map((frame) => (
            // A new frame for each scene: changing the address of an old one
            // would add to the history that the Back button walks.
            <figure key={`${selected}:${picture}:${frame.name}`}>
              <figcaption>
                {frame.name}, {frame.width} by {frame.height}
              </figcaption>
              <iframe
                title={`${scene.title}: ${frame.name}`}
                src={sceneUrl(selected, frame.touch, picture)}
                width={frame.width}
                height={frame.height}
              />
            </figure>
          ))}
        </div>
      </main>
    </div>
  );
}
