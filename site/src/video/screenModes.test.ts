import { afterEach, expect, test, vi } from "vitest";
import { watchScreenModes } from "./screenModes";
import { fakeVideo, fire } from "./testing";

/** What a test gives the page and the video, on top of what jsdom has. */
const added: [object, string][] = [];

function give(target: object, properties: Record<string, unknown>) {
  for (const [name, value] of Object.entries(properties)) {
    Object.defineProperty(target, name, {
      value,
      configurable: true,
      writable: true,
    });
    added.push([target, name]);
  }
}

afterEach(() => {
  for (const [target, name] of added.splice(0)) {
    Reflect.deleteProperty(target, name);
  }
});

function watching() {
  const { video } = fakeVideo();
  const onChange = vi.fn();
  const container = document.createElement("div");
  const modes = watchScreenModes(video, {
    container: () => container,
    onChange,
  });
  return { video, container, modes, onChange };
}

/** A desktop browser: any element can fill the screen. */
function desktop() {
  const all = watching();
  const requestFullscreen = vi.fn(() => Promise.resolve());
  const exitFullscreen = vi.fn(() => Promise.resolve());
  const requestPictureInPicture = vi.fn(() => Promise.resolve());
  const exitPictureInPicture = vi.fn(() => Promise.resolve());
  give(document, {
    fullscreenEnabled: true,
    fullscreenElement: null,
    pictureInPictureEnabled: true,
    pictureInPictureElement: null,
    exitFullscreen,
    exitPictureInPicture,
  });
  give(all.container, { requestFullscreen });
  give(all.video, { requestFullscreen: vi.fn(), requestPictureInPicture });
  return {
    ...all,
    requestFullscreen,
    exitFullscreen,
    requestPictureInPicture,
    exitPictureInPicture,
  };
}

/** An iPhone: only the video can fill the screen, in the system's player. */
function iPhone() {
  const all = watching();
  const webkitEnterFullscreen = vi.fn();
  const webkitExitFullscreen = vi.fn();
  const webkitSetPresentationMode = vi.fn();
  give(all.video, {
    webkitEnterFullscreen,
    webkitExitFullscreen,
    webkitSetPresentationMode,
    webkitDisplayingFullscreen: false,
    webkitPresentationMode: "inline",
  });
  return {
    ...all,
    webkitEnterFullscreen,
    webkitExitFullscreen,
    webkitSetPresentationMode,
  };
}

test("a browser with neither offers neither", () => {
  const { modes } = watching();

  expect(modes.canFullScreen()).toBe(false);
  expect(modes.canPictureInPicture()).toBe(false);
  expect(modes.fullScreen()).toBe(false);
  expect(modes.pictureInPicture()).toBe(false);
  expect(modes.videoAlone()).toBe(false);
});

test("on a desktop the container goes full screen, so what is drawn over the picture comes too", async () => {
  const { modes, container, requestFullscreen, exitFullscreen, onChange } =
    desktop();
  expect(modes.canFullScreen()).toBe(true);

  await modes.setFullScreen(true);
  expect(requestFullscreen).toHaveBeenCalledOnce();

  give(document, { fullscreenElement: container });
  document.dispatchEvent(new Event("fullscreenchange"));
  expect(onChange).toHaveBeenCalledOnce();
  expect(modes.fullScreen()).toBe(true);
  expect(modes.videoAlone()).toBe(false);

  // Already full screen: asking again does nothing.
  await modes.setFullScreen(true);
  expect(requestFullscreen).toHaveBeenCalledOnce();

  await modes.setFullScreen(false);
  expect(exitFullscreen).toHaveBeenCalledOnce();
});

test("a video that is full screen by itself is alone", () => {
  const { modes, video } = desktop();

  give(document, { fullscreenElement: video });

  expect(modes.fullScreen()).toBe(true);
  expect(modes.videoAlone()).toBe(true);
});

test("on an iPhone full screen is the video's own", async () => {
  const {
    modes,
    video,
    webkitEnterFullscreen,
    webkitExitFullscreen,
    onChange,
  } = iPhone();
  expect(modes.canFullScreen()).toBe(true);

  await modes.setFullScreen(true);
  expect(webkitEnterFullscreen).toHaveBeenCalledOnce();

  give(video, { webkitDisplayingFullscreen: true });
  fire(video, "webkitbeginfullscreen");
  expect(onChange).toHaveBeenCalledOnce();
  expect(modes.fullScreen()).toBe(true);
  expect(modes.videoAlone()).toBe(true);

  await modes.setFullScreen(false);
  expect(webkitExitFullscreen).toHaveBeenCalledOnce();
});

test("picture in picture shows the video alone", async () => {
  const {
    modes,
    video,
    requestPictureInPicture,
    exitPictureInPicture,
    onChange,
  } = desktop();
  expect(modes.canPictureInPicture()).toBe(true);

  await modes.setPictureInPicture(true);
  expect(requestPictureInPicture).toHaveBeenCalledOnce();

  give(document, { pictureInPictureElement: video });
  fire(video, "enterpictureinpicture");
  expect(onChange).toHaveBeenCalledOnce();
  expect(modes.pictureInPicture()).toBe(true);
  expect(modes.videoAlone()).toBe(true);

  await modes.setPictureInPicture(false);
  expect(exitPictureInPicture).toHaveBeenCalledOnce();
});

test("picture in picture falls back to Safari's own way", async () => {
  const { modes, video, webkitSetPresentationMode } = iPhone();
  expect(modes.canPictureInPicture()).toBe(true);

  await modes.setPictureInPicture(true);
  expect(webkitSetPresentationMode).toHaveBeenCalledWith("picture-in-picture");

  give(video, { webkitPresentationMode: "picture-in-picture" });
  expect(modes.pictureInPicture()).toBe(true);

  await modes.setPictureInPicture(false);
  expect(webkitSetPresentationMode).toHaveBeenLastCalledWith("inline");
});

test("stops listening when stopped", () => {
  const { modes, video, onChange } = desktop();

  modes.stop();
  document.dispatchEvent(new Event("fullscreenchange"));
  fire(video, "enterpictureinpicture");

  expect(onChange).not.toHaveBeenCalled();
});
