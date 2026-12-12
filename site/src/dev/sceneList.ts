import { scenes } from "@discord-tv/shared/fixtures";
import { IN_THE_PAGE, type PresentationState } from "../player/presentation";

export type SceneName = keyof typeof scenes;

/** Every fixture scene, in the order the fixtures list them. */
export const sceneNames = Object.keys(scenes) as SceneName[];

export const isSceneName = (name: string | null): name is SceneName =>
  name !== null && Object.hasOwn(scenes, name);

/**
 * What the browser does with the picture. The fixtures cannot say, so a
 * scene's address does, with `&picture=fullScreen` for one. Without it the
 * picture plays in the page with both controls offered, as the artboards
 * draw it. `paused` is a picture that is stopped and waits for the viewer.
 */
export const presentations = {
  inThePage: { title: "In the page", presentation: IN_THE_PAGE },
  fullScreen: {
    title: "In full screen",
    presentation: { ...IN_THE_PAGE, fullScreen: true },
  },
  pictureInPicture: {
    title: "In picture in picture",
    presentation: { ...IN_THE_PAGE, pictureInPicture: true },
  },
  neither: {
    title: "In a browser with neither",
    presentation: {
      ...IN_THE_PAGE,
      canFullScreen: false,
      canPictureInPicture: false,
    },
  },
  paused: {
    title: "Stopped, waiting for the viewer",
    presentation: IN_THE_PAGE,
    paused: true,
  },
} satisfies Record<
  string,
  { title: string; presentation: PresentationState; paused?: boolean }
>;

export type PresentationName = keyof typeof presentations;

export const isPresentationName = (
  name: string | null,
): name is PresentationName =>
  name !== null && Object.hasOwn(presentations, name);

/**
 * Where a scene is shown by itself, filling the window. With `touch` the
 * page takes the window for a touch screen whatever it is, and with
 * `picture` the browser is doing that with the picture.
 */
export const sceneUrl = (
  name: SceneName,
  touch = false,
  picture: PresentationName = "inThePage",
) =>
  `scene.html?scene=${name}${touch ? "&touch" : ""}${picture === "inThePage" ? "" : `&picture=${picture}`}`;
