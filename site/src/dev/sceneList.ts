import { scenes } from "@discord-tv/shared/fixtures";

export type SceneName = keyof typeof scenes;

/** Every fixture scene, in the order the fixtures list them. */
export const sceneNames = Object.keys(scenes) as SceneName[];

export const isSceneName = (name: string | null): name is SceneName =>
  name !== null && Object.hasOwn(scenes, name);

/**
 * Where a scene is shown by itself, filling the window. With `touch` the
 * page takes the window for a touch screen whatever it is.
 */
export const sceneUrl = (name: SceneName, touch = false) =>
  `scene.html?scene=${name}${touch ? "&touch" : ""}`;
