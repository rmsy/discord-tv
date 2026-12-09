// What a test of the real page runs against: the fake device, the home
// server encoding with x264, and the built site, each a process of its own.
// A spec of a development page gets the site's dev server in place of the
// built site (`devPage`).
//
//     const harness = useHarness();
//
//     test("a friend opens the link", async ({ page }) => {
//       await page.goto(harness.link);
//     });
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { test, type BrowserContext } from "@playwright/test";
import {
  answers,
  repoFolder,
  run,
  until,
  within,
  type Running,
} from "./processes";
import { startDevServer } from "./devServer";
import { openPages, retryWhenWebKitFreezes } from "./webkitFreeze";

/**
 * Where the built site looks for the home server: `HOME_SERVER_URL` at the
 * top level of site/wrangler.jsonc, which a build cannot be told to change.
 * So there is one home server at a time, and Playwright runs one worker.
 */
export const HOME_SERVER_PORT = 8080;

/** How long the browser gets to hand over an answer it has received. */
const ANSWER_READ_MS = 10_000;
/** How long a page gets to close. One that WebKit froze never does. */
const PAGE_CLOSE_MS = 5_000;

/**
 * The passcode unless a test names its own. It needs encoding, so one
 * written into an address or a header as it stands would not get through.
 */
export const PASSCODE = "e2e pass/&word";

/** A channel as the home server lists it. */
export interface Channel {
  /** Such as "5.1". */
  number: string;
  name: string;
}

export interface HarnessOptions {
  passcode?: string;
  /**
   * More of the home server's settings, by their names in the environment
   * (`SETTINGS` in server/config.ts): `{ IDLE_TIMEOUT_MS: "5000" }`.
   */
  homeServer?: Record<string, string>;
  /**
   * A development page, such as "/src/video/dev/player": the site's dev
   * server is started in place of the built site, which has no such page,
   * and the home server answers its pages instead. Ready once the page is.
   */
  devPage?: string;
}

export interface Harness {
  /**
   * The link a friend is sent: the built site, with the passcode. With
   * `devPage` it is the dev server's, and nothing checks which home server
   * that page looks for: open the development page instead.
   */
  link: string;
  /**
   * The built site alone, such as "http://127.0.0.1:51234". The dev server
   * when the harness was given `devPage`.
   */
  site: string;
  passcode: string;
  /**
   * Every channel the home server lists, in its order. The page opens on
   * the first when the browser remembers none.
   */
  channels: Channel[];
  homeServer: {
    /** Where the page reaches it: "http://localhost:8080". */
    url: string;
    /** The end of what it has logged, one JSON object a line. */
    said: () => string;
    /** Stops it, as when the Mac at home is off. */
    stop: () => Promise<void>;
    /**
     * Starts it again once stopped, with the settings it had. It does
     * nothing while one is running.
     */
    start: () => Promise<void>;
  };
  device: {
    /** The fake device's addresses (server/testing/README.md). */
    url: string;
    streamUrl: string;
    guideUrl: string;
    /**
     * One of the fake device's controls, by name:
     * `control("useAtHome", "5.1")`. The README lists them.
     *
     * @returns What the control returns.
     * @throws When the fake device refuses the call.
     */
    control: (call: string, ...args: unknown[]) => Promise<unknown>;
  };
  /**
   * Notes every viewer the context's pages become, so that `leaveAll` can
   * take them off their channels. `useHarness` does this for each test's
   * own context. One a test makes for itself is the test's to hand over.
   */
  follow: (context: BrowserContext) => void;
  /** Takes every viewer noted so far off their channel. */
  leaveAll: () => Promise<void>;
  /** Stops all three and deletes what they wrote. */
  stop: () => Promise<void>;
}

/**
 * The channel at this place in the home server's list, counted from 0.
 *
 * @throws When the list is too short.
 */
export function channelAt(
  { channels }: Pick<Harness, "channels">,
  index: number,
): Channel {
  const found = channels[index];
  if (!found) {
    throw new Error(
      `The home server lists no channel at ${index}: it has ${channels.length}`,
    );
  }
  return found;
}

/** The passcode as the contract sends it in a header. */
export const bearer = (passcode: string) => ({
  Authorization: `Bearer ${encodeURIComponent(passcode)}`,
});

/**
 * Runs the fake device and reads the addresses it prints once it is ready.
 * Its guide is moved to now, and stays there whatever a test does, so that
 * something is on whatever the date.
 */
async function startFakeDevice() {
  // Its first start on a machine makes the sample streams.
  const fake = run("server", [
    ...["--import", "tsx", "testing/main.ts"],
    ...["--guide-time", new Date().toISOString()],
  ]);
  const addresses = await until("The fake device", fake, () => {
    // A warning may come before it, so not simply the first line.
    const line = fake
      .said()
      .split("\n")
      .find((line) => line.startsWith('{"') && line.endsWith("}"));
    return line === undefined
      ? undefined
      : (JSON.parse(line) as {
          url: string;
          streamUrl: string;
          guideUrl: string;
          controlUrl: string;
        });
  });
  return { ...addresses, stop: fake.stop };
}

/**
 * Serves `pnpm build`'s output the way Cloudflare does, worker included.
 *
 * @throws When the build looks for the home server anywhere but at
 *   `homeServerUrl`.
 */
async function startBuiltSite(homeServerUrl: string) {
  if (!existsSync(join(repoFolder("site"), "dist/client/index.html"))) {
    throw new Error(
      "The site is not built. `pnpm test:e2e` builds it first, and so does `pnpm build`.",
    );
  }
  // Vite itself, not `pnpm preview`: pnpm does not pass the signal that stops it.
  const site = run("site", [
    "node_modules/vite/bin/vite.js",
    "preview",
    // Vite finds the port and says which, so nothing can take it in between.
    // By number, because "localhost" is two addresses and a port free on one
    // may be someone else's on the other.
    ...["--host", "127.0.0.1", "--port", "0"],
    // A dev server left running in the repo would otherwise refuse this one.
    "--bypass-lock",
  ]);
  const url = await until(
    "The built site",
    site,
    () =>
      // The address is in colour.
      /Local:\s+(http:\/\/[\d.:]+)/.exec(
        stripVTControlCharacters(site.said()),
      )?.[1],
  );
  // The worker's own route, so the worker is running and not only the files.
  const config = await until("The built site", site, () =>
    answers(`${url}/config`),
  );
  const built = (await config.json()) as { homeServerUrl?: string };
  if (built.homeServerUrl !== homeServerUrl) {
    await site.stop();
    throw new Error(
      `The built site would look for the home server at ${built.homeServerUrl}, not at ${homeServerUrl}, where the tests start it. ` +
        "A site/.dev.vars or site/.env file that sets HOME_SERVER_URL does that: move it away and build the site again.",
    );
  }
  return { origin: url, stop: site.stop };
}

/**
 * Starts the fake device, the home server and the built site, or the
 * site's dev server when `devPage` is given.
 *
 * Most tests want `useHarness`, which starts them before a file's tests and
 * stops them after.
 */
export async function startHarness(
  options: HarnessOptions = {},
): Promise<Harness> {
  const { passcode = PASSCODE } = options;
  const homeServerUrl = `http://localhost:${HOME_SERVER_PORT}`;
  /** Undoes each step of the start. The last one made goes first. */
  const stops: (() => Promise<unknown>)[] = [];
  const stop = async () => {
    for (const stopOne of stops.splice(0).reverse()) await stopOne();
  };

  try {
    const folder = await mkdtemp(join(tmpdir(), "discord-tv-e2e-"));
    stops.push(() => rm(folder, { recursive: true, force: true }));
    const starting = [
      startFakeDevice(),
      options.devPage === undefined
        ? startBuiltSite(homeServerUrl)
        : startDevServer(options.devPage),
    ] as const;
    // Each is stopped whatever became of the other.
    for (const started of starting) {
      stops.push(() => started.then(({ stop }) => stop()).catch(() => {}));
    }
    const [device, site] = await Promise.all(starting);

    let homeServer: Running | null = null;
    /**
     * Starts one and gives the channels it lists. The first start downloads
     * the guide, and is not ready until it has. Later ones read it back.
     */
    const startHomeServer = async (first = false): Promise<Channel[]> => {
      const started = run("server", ["--import", "tsx", "index.ts"], {
        PASSCODE: passcode,
        DEVICE_URL: device.url,
        DEVICE_STREAM_URL: device.streamUrl,
        GUIDE_URL: device.guideUrl,
        SITE_ORIGIN: site.origin,
        ENCODER: "x264",
        HLS_DIR: join(folder, "hls"),
        GUIDE_CACHE_DIR: join(folder, "guide"),
        HOST: "127.0.0.1",
        PORT: String(HOME_SERVER_PORT),
        ...options.homeServer,
      });
      homeServer = started;
      // Its own word that it is listening, and then what the page asks
      // first, where the page will look. The answer alone could be a home
      // server left over on the port, with this one unable to start.
      const listed = await until("The home server", started, () => {
        const said = started.said();
        // It would try again only minutes later.
        if (first && said.includes('"event":"guide_download_failed"')) {
          throw new Error(
            `The home server could not download the guide:\n${said.slice(-2000)}`,
          );
        }
        const ready =
          said.includes('"event":"listening"') &&
          (!first || said.includes('"event":"guide_downloaded"'));
        return ready
          ? answers(`${homeServerUrl}/channels`, { headers: bearer(passcode) })
          : undefined;
      });
      const { channels } = (await listed.json()) as { channels?: Channel[] };
      if (!Array.isArray(channels)) {
        throw new Error(`${homeServerUrl}/channels did not list the channels`);
      }
      // What is on changes as the clock goes, and is not the channel.
      return channels.map(({ number, name }) => ({ number, name }));
    };
    const stopHomeServer = async () => {
      await homeServer?.stop();
    };
    // It is the last started, so the first stopped: its ffmpegs go while the
    // device they read from is still there.
    stops.push(stopHomeServer);
    const channels = await startHomeServer(true);

    /** Each a viewer's session id, once the home server has answered. */
    const viewers: Promise<string | undefined>[] = [];

    return {
      link: `${site.origin}/?passcode=${encodeURIComponent(passcode)}`,
      site: site.origin,
      passcode,
      channels,
      homeServer: {
        url: homeServerUrl,
        said: () => homeServer?.said() ?? "",
        stop: stopHomeServer,
        start: async () => {
          if (!homeServer?.running()) await startHomeServer();
        },
      },
      device: {
        url: device.url,
        streamUrl: device.streamUrl,
        guideUrl: device.guideUrl,
        async control(call, ...args) {
          const answer = await fetch(device.controlUrl, {
            method: "POST",
            body: JSON.stringify({ call, args }),
          });
          const said = (await answer.json()) as {
            result?: unknown;
            error?: string;
          };
          if (!answer.ok) {
            throw new Error(`The fake device refused ${call}: ${said.error}`);
          }
          return said.result;
        },
      },
      follow(context) {
        context.on("response", (response) => {
          const watch =
            response.url() === `${homeServerUrl}/watch` &&
            response.request().method() === "POST";
          if (!watch || !response.ok()) return;
          viewers.push(
            // A browser that has stopped answering must not hold up the end
            // of the test.
            within(
              ANSWER_READ_MS,
              response.json().then(
                ({ sessionId }: { sessionId: string }) => sessionId,
                // The page went before the answer was read.
                () => undefined,
              ),
              undefined,
            ),
          );
        });
      },
      async leaveAll() {
        const sessionIds = new Set(await Promise.all(viewers.splice(0)));
        for (const sessionId of sessionIds) {
          if (sessionId === undefined) continue;
          await fetch(`${homeServerUrl}/watch/leave`, {
            method: "POST",
            headers: {
              ...bearer(passcode),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ sessionId }),
            // A test may have stopped the home server, and then nobody is on.
          }).catch(() => {});
        }
      },
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Gives a file's tests a harness: started before the first and stopped
 * after the last. After each test every page is closed, every viewer is
 * taken off their channel, a home server the test stopped is started again
 * and the fake device is put back as it first was. A test whose WebKit page
 * froze gets one more try (`retryWhenWebKitFreezes`). Call it once, at the
 * top of the file or of a `describe`.
 *
 * A context a test makes for another viewer goes to `harness.follow`, and
 * is closed after the test. The test must not close it itself: the freeze
 * check would then miss a page of it that froze.
 *
 * What it returns is filled in when the harness has started, so read it
 * inside a test or a hook, not beside the call.
 */
export function useHarness(options: HarnessOptions = {}): Harness {
  const harness = {} as Harness;
  let started: Harness | undefined;
  /** Contexts a test made for other viewers, given to `follow`. */
  const others: BrowserContext[] = [];
  // Every test here starts a video sooner or later.
  retryWhenWebKitFreezes();

  test.beforeAll(async () => {
    // The fake device's first start on a machine makes the sample streams.
    test.setTimeout(240_000);
    const harnessed = await startHarness(options);
    started = harnessed;
    Object.assign(harness, harnessed, {
      follow(context: BrowserContext) {
        harnessed.follow(context);
        others.push(context);
      },
    });
  });

  test.beforeEach(({ context }) => {
    started?.follow(context);
  });

  // After the hook above that looks for a frozen page, which needs the pages
  // open: a file's hooks run in the order they were made.
  test.afterEach(async ({ browser }) => {
    // The pages go first, with the contexts the test opened for other
    // viewers. A page left open asks to watch again as soon as it finds its
    // viewer gone, and that viewer would keep the channel on into the next
    // test. A page that is closed may not get its own goodbye out.
    await Promise.all(
      [...openPages(browser), ...others.splice(0)].map((closing) =>
        within(PAGE_CLOSE_MS, closing.close(), null),
      ),
    );
    if (!started) return;
    await started.leaveAll();
    // The next test starts from a device as it first was and a home server
    // that is running, whatever this one did to either. The device first, so
    // a home server that starts on it finds the guide it started with.
    await started.device.control("reset");
    await started.homeServer.start();
  });

  test.afterAll(() => started?.stop());

  return harness;
}
