import { afterEach, expect, test, vi } from "vitest";
import { watchPresentation } from "./presentation";

// jsdom has no full screen and no picture in picture, so each test gives the
// page and the video what one kind of browser has.

const added: [object, string][] = [];

/** Sets a property the browser would have, until the test ends. */
function give(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, configurable: true });
  added.push([target, name]);
}

afterEach(() => {
  for (const [target, name] of added.splice(0)) {
    Reflect.deleteProperty(target, name);
  }
});

function watch(video = document.createElement("video")) {
  const onChange = vi.fn();
  const stop = new AbortController();
  const presentation = watchPresentation(video, onChange, stop.signal);
  // What full screen takes: the whole page.
  const target = document.documentElement;
  return { video, target, onChange, presentation, stop };
}

test("a browser with neither says so", () => {
  const { presentation } = watch();
  expect(presentation.read()).toEqual({
    fullScreen: false,
    pictureInPicture: false,
    canFullScreen: false,
    canPictureInPicture: false,
  });
  expect(presentation.alone()).toBe(false);
  // Asking changes nothing and throws nothing.
  presentation.toggleFullScreen();
  presentation.togglePictureInPicture();
});

test("full screen takes the whole page, so the controls and captions go with the picture", () => {
  const { target, presentation, onChange } = watch();
  give(document, "fullscreenEnabled", true);
  const request = vi.fn(() => Promise.resolve());
  give(target, "requestFullscreen", request);
  const exit = vi.fn(() => Promise.resolve());
  give(document, "exitFullscreen", exit);
  expect(presentation.read().canFullScreen).toBe(true);

  presentation.toggleFullScreen();
  expect(request).toHaveBeenCalledOnce();

  give(document, "fullscreenElement", target);
  document.dispatchEvent(new Event("fullscreenchange"));
  expect(onChange).toHaveBeenCalledOnce();
  expect(presentation.read().fullScreen).toBe(true);
  // The page is what is full screen, so its own drawing is still seen.
  expect(presentation.alone()).toBe(false);

  presentation.toggleFullScreen();
  expect(exit).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

test("a refusal to go full screen is not an error", async () => {
  const { target, presentation } = watch();
  give(document, "fullscreenEnabled", true);
  give(target, "requestFullscreen", () => Promise.reject(new TypeError("no")));

  // Vitest fails the run on a rejection that nothing handles.
  presentation.toggleFullScreen();
  await new Promise((resolve) => setTimeout(resolve));
});

test("on an iPhone the video alone goes full screen, in the phone's own player", () => {
  const { video, presentation, onChange } = watch();
  const enter = vi.fn();
  const exit = vi.fn();
  give(video, "webkitEnterFullscreen", enter);
  give(video, "webkitExitFullscreen", exit);
  give(video, "webkitPresentationMode", "inline");
  expect(presentation.read()).toMatchObject({
    canFullScreen: true,
    fullScreen: false,
  });

  presentation.toggleFullScreen();
  expect(enter).toHaveBeenCalledOnce();

  give(video, "webkitPresentationMode", "fullscreen");
  video.dispatchEvent(new Event("webkitpresentationmodechanged"));
  expect(onChange).toHaveBeenCalledOnce();
  expect(presentation.read().fullScreen).toBe(true);
  expect(presentation.alone()).toBe(true);

  presentation.toggleFullScreen();
  expect(exit).toHaveBeenCalledOnce();
  expect(enter).toHaveBeenCalledOnce();
});

test("an iPhone that refuses full screen before the video has loaded changes nothing", () => {
  const { video, presentation } = watch();
  give(video, "webkitEnterFullscreen", () => {
    throw new DOMException("not yet", "InvalidStateError");
  });
  expect(() => presentation.toggleFullScreen()).not.toThrow();
});

test("an older iPhone says it is full screen another way", () => {
  const { video, presentation, onChange } = watch();
  give(video, "webkitDisplayingFullscreen", true);
  video.dispatchEvent(new Event("webkitbeginfullscreen"));
  expect(onChange).toHaveBeenCalledOnce();
  expect(presentation.read().fullScreen).toBe(true);
  expect(presentation.alone()).toBe(true);
});

test("picture in picture opens and closes", () => {
  const { video, presentation, onChange } = watch();
  give(document, "pictureInPictureEnabled", true);
  const request = vi.fn(() => Promise.resolve());
  give(video, "requestPictureInPicture", request);
  const exit = vi.fn(() => Promise.resolve());
  give(document, "exitPictureInPicture", exit);
  expect(presentation.read().canPictureInPicture).toBe(true);

  presentation.togglePictureInPicture();
  expect(request).toHaveBeenCalledOnce();

  give(document, "pictureInPictureElement", video);
  video.dispatchEvent(new Event("enterpictureinpicture"));
  expect(onChange).toHaveBeenCalledOnce();
  expect(presentation.read().pictureInPicture).toBe(true);
  // Chrome does not say where the video is, and its small window shows no
  // captions either way, so the page keeps drawing them.
  expect(presentation.alone()).toBe(false);

  presentation.togglePictureInPicture();
  expect(exit).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

test("another video in picture in picture is not this one", () => {
  const { presentation } = watch();
  give(document, "pictureInPictureElement", document.createElement("video"));
  expect(presentation.read().pictureInPicture).toBe(false);
});

test("Safari's own picture in picture is used where the standard one is missing", () => {
  const { video, presentation } = watch();
  const set = vi.fn();
  give(video, "webkitSupportsPresentationMode", (mode: string) =>
    ["inline", "picture-in-picture"].includes(mode),
  );
  give(video, "webkitSetPresentationMode", set);
  give(video, "webkitPresentationMode", "inline");
  expect(presentation.read().canPictureInPicture).toBe(true);

  presentation.togglePictureInPicture();
  expect(set).toHaveBeenLastCalledWith("picture-in-picture");

  give(video, "webkitPresentationMode", "picture-in-picture");
  expect(presentation.read().pictureInPicture).toBe(true);
  expect(presentation.alone()).toBe(true);

  presentation.togglePictureInPicture();
  expect(set).toHaveBeenLastCalledWith("inline");
});

test("once the signal ends it, nothing is reported", () => {
  const { video, onChange, stop } = watch();
  stop.abort();
  video.dispatchEvent(new Event("enterpictureinpicture"));
  video.dispatchEvent(new Event("webkitpresentationmodechanged"));
  document.dispatchEvent(new Event("fullscreenchange"));
  expect(onChange).not.toHaveBeenCalled();
});
