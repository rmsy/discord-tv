import { afterEach, describe, expect, it, vi } from "vitest";
import { canSetVolume } from "./volume";

/** Makes every video answer `matches` as Safari would. */
const videosAnswer = (matches: (selector: string) => boolean) =>
  vi.spyOn(HTMLVideoElement.prototype, "matches").mockImplementation(matches);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("canSetVolume", () => {
  it("is false where Safari marks a video volume-locked", () => {
    videosAnswer((selector) => selector === ":volume-locked");
    expect(canSetVolume()).toBe(false);
  });

  it("is true where a video is not volume-locked", () => {
    videosAnswer(() => false);
    expect(canSetVolume()).toBe(true);
  });

  it("is true where the browser does not know the selector", () => {
    videosAnswer(() => {
      throw new SyntaxError("':volume-locked' is not a valid selector");
    });
    expect(canSetVolume()).toBe(true);
  });
});
