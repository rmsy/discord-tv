/**
 * What the browser is doing with the picture, and what it can do. The video
 * engine knows, and the live page passes it on.
 */
export interface PresentationState {
  /** The page fills the screen. */
  fullScreen: boolean;
  /** The picture plays in a window of its own. */
  pictureInPicture: boolean;
  /** False where the browser cannot do it, so its control is left out. */
  canFullScreen: boolean;
  canPictureInPicture: boolean;
}

/** In the page, with full screen and picture in picture both offered. */
export const IN_THE_PAGE: PresentationState = {
  fullScreen: false,
  pictureInPicture: false,
  canFullScreen: true,
  canPictureInPicture: true,
};
