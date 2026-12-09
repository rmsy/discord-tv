// The video engine's development page (site/src/video/dev/) playing the home
// server's own stream: the fake device's MPEG-2 sample, which carries
// captions and two audio tracks, transcoded by the real server with x264.
// The built site has no such page, so the harness serves the site's dev
// server in its place.
//
//     const engine = useEnginePage();
//
//     test("plays", async ({ page }) => {
//       const { targetDelayMs } = await engine.watch(page);
//     });
import { expect, test, type Page } from "@playwright/test";
import { useHarness, type Channel, type Harness } from "./harness";
import { channelsByCodec } from "./lineup";
import { hlsRequests } from "./page";

// What the engine's development page leaves on `window`: as much of
// site/src/video/ as the specs read, which they cannot import. Declared once
// here for every file in e2e/: a second declaration of another shape does
// not compile.
declare global {
  interface Window {
    videoEngine: {
      video: HTMLVideoElement;
      state: {
        get(): {
          playback: string;
          muted: boolean;
          captionTrack: string | null;
          fullScreen: boolean;
          pictureInPicture: boolean;
          stream: {
            tracks: {
              captions: { id: string; label: string }[];
              audio: { id: string; label: string; language: string | null }[];
            };
            audioTrack: string;
          } | null;
        };
      };
      delayMs(): number | null;
      destroy(): void;
    };
    videoErrors: { kind: string }[];
  }
}

/** The engine's development page, on the site's dev server. */
const PLAYER = "/src/video/dev/player";

export interface Watching {
  /** Every request for a playlist or a segment so far. */
  hls: URL[];
  sessionId: string;
  /** The delay behind its clock the home server asks the picture to keep. */
  targetDelayMs: number;
}

export interface EnginePage {
  harness: Harness;
  /**
   * Opens the engine's page on the channel and waits for the picture to
   * move. The harness takes the viewer off the channel after the test, also
   * when the picture never starts.
   */
  watch: (page: Page) => Promise<Watching>;
}

/**
 * Gives a file's tests the harness with the site's dev server, and the
 * engine's page on an MPEG-2 channel. Call it once, at the top of the file.
 */
export function useEnginePage(): EnginePage {
  const harness = useHarness({ devPage: PLAYER });
  /** The channel every test watches: the first MPEG-2 one listed. */
  let channel: Channel | undefined;

  // After the harness's own, which starts the processes.
  test.beforeAll(async () => {
    channel = (await channelsByCodec(harness))("MPEG2")[0];
    if (!channel) throw new Error("The home server lists no MPEG-2 channel");
  });

  return {
    harness,
    async watch(page) {
      if (!channel) throw new Error("The harness has not started");
      const homeServer = harness.homeServer.url;
      const hls = hlsRequests(page, homeServer);
      const answered = page.waitForResponse(
        (response) => response.url() === `${homeServer}/watch`,
        { timeout: 60_000 },
      );
      // The passcode as a link carries it (site/src/api/passcode.ts).
      await page.goto(
        `${harness.site}${PLAYER}?server=${homeServer}` +
          `&channel=${channel.number}` +
          `&passcode=${encodeURIComponent(harness.passcode)}`,
      );
      const { sessionId, targetDelayMs } = (await (await answered).json()) as {
        sessionId: string;
        targetDelayMs: number;
      };

      await expect
        .poll(() => playback(page), { timeout: 30_000 })
        .toBe("playing");
      return { hls, sessionId, targetDelayMs };
    },
  };
}

/** The engine's state, as `engine.state.get()` gives it. */
export const state = (page: Page) =>
  page.evaluate(() => window.videoEngine.state.get());

/** Where the engine is in playing, such as "playing" or "idle". */
export const playback = (page: Page) =>
  state(page).then(({ playback }) => playback);

/** Every error the engine has reported, oldest first. */
export const errors = (page: Page) => page.evaluate(() => window.videoErrors);
