// Full screen and picture in picture, including the iPhone's own.

/** What Safari adds to a video element. An iPhone has only these. */
interface SafariVideo extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSetPresentationMode?: (
    mode: "inline" | "picture-in-picture" | "fullscreen",
  ) => void;
  webkitPresentationMode?: string;
}

export interface ScreenModesOptions {
  /**
   * What goes full screen with the picture, so that whatever the page draws
   * over it comes too. Null when it is not on the page.
   */
  container: () => Element | null;
  /** Full screen or picture in picture began or ended. */
  onChange: () => void;
}

export interface ScreenModes {
  canFullScreen(): boolean;
  fullScreen(): boolean;
  setFullScreen(on: boolean): Promise<void>;
  canPictureInPicture(): boolean;
  pictureInPicture(): boolean;
  setPictureInPicture(on: boolean): Promise<void>;
  /**
   * True while only the video is showing: picture in picture, the iPhone's
   * own full screen, or the video made full screen by itself. Nothing the
   * page draws over the picture is visible then, and the system's own
   * controls are.
   */
  videoAlone(): boolean;
  stop(): void;
}

export function watchScreenModes(
  video: HTMLVideoElement,
  { container, onChange }: ScreenModesOptions,
): ScreenModes {
  const safari: SafariVideo = video;
  const page = video.ownerDocument;
  const stopping = new AbortController();
  const { signal } = stopping;

  // An iPhone can make only a video full screen, never an element around
  // it, and its Safari has none of the standard full screen API.
  const canFillWithElement = () =>
    page.fullscreenEnabled && typeof video.requestFullscreen === "function";
  const fullScreenElement = (): Element | null =>
    page.fullscreenElement ?? null;
  const iPhoneFullScreen = () => safari.webkitDisplayingFullscreen === true;
  const fullScreen = () => fullScreenElement() !== null || iPhoneFullScreen();

  const standardPictureInPicture = () =>
    page.pictureInPictureEnabled &&
    typeof video.requestPictureInPicture === "function";
  const pictureInPicture = () =>
    page.pictureInPictureElement === video ||
    safari.webkitPresentationMode === "picture-in-picture";

  page.addEventListener("fullscreenchange", onChange, { signal });
  for (const event of [
    "webkitbeginfullscreen",
    "webkitendfullscreen",
    "enterpictureinpicture",
    "leavepictureinpicture",
    "webkitpresentationmodechanged",
  ]) {
    video.addEventListener(event, onChange, { signal });
  }

  return {
    canFullScreen: () =>
      canFillWithElement() ||
      typeof safari.webkitEnterFullscreen === "function",
    fullScreen,
    async setFullScreen(on) {
      if (on === fullScreen()) return;
      if (!on) {
        if (fullScreenElement() !== null) await page.exitFullscreen();
        else safari.webkitExitFullscreen?.();
      } else if (canFillWithElement()) {
        await (container() ?? video).requestFullscreen();
      } else {
        safari.webkitEnterFullscreen?.();
      }
    },
    canPictureInPicture: () =>
      standardPictureInPicture() ||
      typeof safari.webkitSetPresentationMode === "function",
    pictureInPicture,
    async setPictureInPicture(on) {
      if (on === pictureInPicture()) return;
      if (!standardPictureInPicture()) {
        safari.webkitSetPresentationMode?.(
          on ? "picture-in-picture" : "inline",
        );
      } else if (on) {
        await video.requestPictureInPicture();
      } else {
        await page.exitPictureInPicture();
      }
    },
    videoAlone: () =>
      pictureInPicture() || iPhoneFullScreen() || fullScreenElement() === video,
    stop: () => stopping.abort(),
  };
}
