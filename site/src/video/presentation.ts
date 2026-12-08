// Full screen and picture in picture (P2), on every browser the site
// supports. Two of them need saying:
//
// - An iPhone can make only a video element full screen, never the page
//   around it (WebKit bug 206854). There the video alone goes full screen, in
//   the phone's own player.
// - Whenever Safari shows the video on its own, in that player or in picture
//   in picture, nothing the page draws goes with it. Captions then have to be
//   drawn by the browser (docs/findings/captions.md).

/** Where Safari is showing a video. Other browsers do not say. */
type WebKitPresentationMode = "inline" | "picture-in-picture" | "fullscreen";

/** What Safari adds to a video element. */
interface WebKitVideo extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitPresentationMode?: WebKitPresentationMode;
  webkitSetPresentationMode?: (mode: WebKitPresentationMode) => void;
  webkitSupportsPresentationMode?: (mode: WebKitPresentationMode) => boolean;
}

export interface PresentationState {
  fullScreen: boolean;
  pictureInPicture: boolean;
  /** False where the browser has no way to do it, so a control can be left out. */
  canFullScreen: boolean;
  canPictureInPicture: boolean;
}

export interface Presentation {
  read: () => PresentationState;
  /**
   * True while Safari shows the video on its own, away from the page. What
   * the page draws over the picture is then not seen.
   */
  alone: () => boolean;
  toggleFullScreen: () => void;
  togglePictureInPicture: () => void;
}

const VIDEO_EVENTS = [
  "enterpictureinpicture",
  "leavepictureinpicture",
  "webkitpresentationmodechanged",
  "webkitbeginfullscreen",
  "webkitendfullscreen",
];

/** A browser refuses when the viewer did not ask, and there is nothing to show for it. */
const refused = (asked: Promise<unknown>): void => {
  asked.catch(() => undefined);
};

/**
 * Full screen takes the whole page where the browser can do that to any
 * element, so that the controls and captions go with the picture (D31).
 *
 * @param onChange Called whenever what `read` or `alone` answers may have
 *   changed.
 * @param signal Stops the listening.
 */
export function watchPresentation(
  element: HTMLVideoElement,
  onChange: () => void,
  signal: AbortSignal,
): Presentation {
  const video: WebKitVideo = element;
  const page = video.ownerDocument;

  const mode = (): WebKitPresentationMode =>
    video.webkitPresentationMode ??
    (video.webkitDisplayingFullscreen ? "fullscreen" : "inline");
  const supportsWebKitPictureInPicture = (): boolean =>
    video.webkitSupportsPresentationMode?.("picture-in-picture") === true;

  for (const event of VIDEO_EVENTS) {
    video.addEventListener(event, onChange, { signal });
  }
  page.addEventListener("fullscreenchange", onChange, { signal });

  return {
    read: () => ({
      fullScreen: page.fullscreenElement != null || mode() === "fullscreen",
      pictureInPicture:
        page.pictureInPictureElement === video ||
        mode() === "picture-in-picture",
      canFullScreen:
        page.fullscreenEnabled === true ||
        typeof video.webkitEnterFullscreen === "function",
      canPictureInPicture:
        page.pictureInPictureEnabled === true ||
        supportsWebKitPictureInPicture(),
    }),

    alone: () => mode() !== "inline",

    toggleFullScreen() {
      if (page.fullscreenElement) return refused(page.exitFullscreen());
      if (mode() === "fullscreen") return video.webkitExitFullscreen?.();
      if (page.fullscreenEnabled) {
        return refused(page.documentElement.requestFullscreen());
      }
      try {
        video.webkitEnterFullscreen?.();
      } catch {
        // The phone refuses until the video knows its own size.
      }
    },

    togglePictureInPicture() {
      if (page.pictureInPictureElement === video) {
        return refused(page.exitPictureInPicture());
      }
      if (page.pictureInPictureEnabled) {
        return refused(video.requestPictureInPicture());
      }
      if (supportsWebKitPictureInPicture()) {
        video.webkitSetPresentationMode?.(
          mode() === "picture-in-picture" ? "inline" : "picture-in-picture",
        );
      }
    },
  };
}
