import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import {
  bearer,
  channelAt,
  HOME_SERVER_PORT,
  startHarness,
  useHarness,
} from "./harness";
import { expectWatching } from "./page";

// The parts of the harness that the main path (e2e/watch.spec.ts) does not
// lean on, checked here so that the specs that do find them working.

/** A programme as `/channels` and `/guide` give it, times in milliseconds. */
interface Programme {
  startsAt: number;
  endsAt: number;
}

/** For a test that opens no page. */
const ONE_BROWSER = "No page is opened, so one browser is enough.";

test.describe("as it starts by itself", () => {
  const harness = useHarness();

  /** The channel of every tuner the fake device has in use. */
  const tunersInUse = async () =>
    ((await harness.device.control("tuners")) as { VctNumber?: string }[])
      .map((tuner) => tuner.VctNumber)
      .filter((channel) => channel !== undefined);

  test("takes every viewer it noted off their channel", async ({ page }) => {
    test.setTimeout(90_000);
    const first = channelAt(harness, 0);
    await page.goto(harness.link);
    await expectWatching(page, first);
    expect(await tunersInUse()).toEqual([first.number]);

    // The page stays open and says no goodbye of its own. It would ask to
    // watch again on finding its viewer gone, so that is kept from leaving.
    await page.route(`${harness.homeServer.url}/watch`, (route) =>
      route.abort(),
    );
    await harness.leaveAll();
    await expect.poll(tunersInUse, { timeout: 15_000 }).toEqual([]);
  });

  test("stops the home server and starts it again", async ({ request }) => {
    test.setTimeout(60_000);
    const channels = `${harness.homeServer.url}/channels`;
    const headers = bearer(harness.passcode);

    await harness.homeServer.stop();
    await expect(request.get(channels, { headers })).rejects.toThrow();

    await harness.homeServer.start();
    const answer = await request.get(channels, { headers });
    expect(await answer.json()).toMatchObject({ channels: harness.channels });
    // Already running: nothing to do.
    await harness.homeServer.start();
  });

  test("lets a test leave the home server stopped and the device changed", async () => {
    await harness.device.control("useAtHome", channelAt(harness, 0).number);
    await harness.device.control("setGuideTime", "2027-01-01T00:00:00Z");
    await harness.homeServer.stop();
  });

  test("and gives the next test both as they first were, with a guide on now", async ({
    request,
  }) => {
    const { url } = harness.homeServer;
    const headers = bearer(harness.passcode);
    const now = Date.now();
    const onNow = ({ startsAt, endsAt }: Programme) =>
      startsAt <= now && now < endsAt;

    const answer = await request.get(`${url}/channels`, { headers });
    expect(answer.status()).toBe(200);
    expect(await tunersInUse()).toEqual([]);
    // Whatever the date: the fake's guide was moved to the harness's start.
    const { channels } = (await answer.json()) as {
      channels: { now: Programme | null }[];
    };
    expect(channels.some(({ now: on }) => on !== null && onNow(on))).toBe(true);
    const guide = await request.get(`${url}/guide?from=${now}&to=${now + 1}`, {
      headers,
    });
    const { channels: rows } = (await guide.json()) as {
      channels: { programmes: Programme[] }[];
    };
    expect(rows.some(({ programmes }) => programmes.some(onNow))).toBe(true);

    // And the device's guide is back at that time, should it be downloaded
    // again.
    const { DeviceAuth } = (await (
      await request.get(`${harness.device.url}/discover.json`)
    ).json()) as { DeviceAuth: string };
    const xmltv = await (
      await request.get(`${harness.device.guideUrl}?DeviceAuth=${DeviceAuth}`)
    ).text();
    /** "20261208050000 +0000" in milliseconds. */
    const xmltvTime = (time: string) =>
      Date.parse(
        time.replace(/^(.{4})(..)(..)(..)(..)(..) .*/, "$1-$2-$3T$4:$5:$6Z"),
      );
    const programmes = [
      ...xmltv.matchAll(/<programme start="([^"]+)" stop="([^"]+)"/g),
    ].map(([, start = "", stop = ""]) => ({
      startsAt: xmltvTime(start),
      endsAt: xmltvTime(stop),
    }));
    expect(programmes.length, "programmes read from the guide").toBeGreaterThan(
      0,
    );
    expect(programmes.some(onNow)).toBe(true);
  });

  test("passes a control on to the fake device", async () => {
    const first = channelAt(harness, 0);
    const tuner = await harness.device.control("useAtHome", first.number);
    expect(await tunersInUse()).toEqual([first.number]);
    await harness.device.control("releaseAtHome", tuner);
    expect(await tunersInUse()).toEqual([]);

    await expect(harness.device.control("noSuchControl")).rejects.toThrow(
      "The fake device refused noSuchControl",
    );
  });
});

test.describe("with settings of the test's own", () => {
  test.skip(({ browserName }) => browserName !== "chromium", ONE_BROWSER);
  const passcode = "another passcode";
  const harness = useHarness({
    passcode,
    // Seen from outside in the header that names who may ask.
    homeServer: { SITE_ORIGIN: "http://elsewhere.test" },
  });

  test("gives the home server the passcode and the settings", async ({
    request,
  }) => {
    expect(harness.link).toBe(`${harness.site}/?passcode=another%20passcode`);
    const answer = await request.get(`${harness.homeServer.url}/channels`, {
      headers: { ...bearer(passcode), Origin: "http://elsewhere.test" },
    });
    expect(answer.status()).toBe(200);
    expect(answer.headers()["access-control-allow-origin"]).toBe(
      "http://elsewhere.test",
    );
  });
});

test("says so when something else has the home server's port", async ({
  browserName,
}) => {
  test.skip(browserName !== "chromium", ONE_BROWSER);
  test.setTimeout(120_000);
  // As a home server left over from an earlier run would: it answers
  // everything, the page's first question included.
  const other = createServer((_, answer) => answer.end("{}")).listen(
    HOME_SERVER_PORT,
    // The home server's own address. On every address, a Mac would let the
    // home server start beside it.
    "127.0.0.1",
  );
  await once(other, "listening");
  const started = startHarness();
  try {
    await expect(started).rejects.toThrow(
      /The home server did not start:[^]*EADDRINUSE/,
    );
  } finally {
    // One that did start is not left running.
    await started.then(
      (harness) => harness.stop(),
      () => {},
    );
    other.close();
    await once(other, "close");
  }
});
