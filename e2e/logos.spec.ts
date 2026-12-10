import { expect, test, type Locator, type Page } from "@playwright/test";
import { bearer, channelAt, useHarness, type Channel } from "./helpers/harness";
import { channelsOutOfGuide } from "./helpers/lineup";
import {
  channelRow,
  escaped,
  expectWatching,
  openChannels,
  privateHeading,
} from "./helpers/page";
import { answers } from "./helpers/processes";
import { whitest } from "./helpers/pixels";

// Channel logos (D33): the home server keeps a copy of each logo the free
// guide names, and the page shows it in the drawer, asking for it with the
// passcode. The fake device's guide names synthetic logos: a light one, a
// dark one and one with nothing in it (server/testing/fixtures/device).

const harness = useHarness();

/** A channel as `/channels` lists it, logo and all. */
interface Listed extends Channel {
  logo?: { id: string; dark: boolean } | null;
}

/** The first channel listed with a dark logo, or with a light one. */
const withLogo = (listed: Listed[], dark: boolean) =>
  listed.find(({ logo }) => logo?.dark === dark);

/** A channel listed with a logo. */
type Logoed = Listed & { logo: NonNullable<Listed["logo"]> };

let light: Logoed;
let dark: Logoed;
/** One the guide does not name, so the home server never has its logo. */
let none: Channel;

// After the harness has started: hooks run in the order they were made.
test.beforeAll(async () => {
  const [listed, [outOfGuide]] = await Promise.all([
    listedOnceLogosArrive(),
    channelsOutOfGuide(harness),
  ]);
  const logoed = (wanted: boolean): Logoed => {
    const found = withLogo(listed, wanted);
    if (!found?.logo) throw new Error("A logo the home server listed went");
    return { ...found, logo: found.logo };
  };
  light = logoed(false);
  dark = logoed(true);
  if (!outOfGuide) throw new Error("The guide names every listed channel");
  none = outOfGuide;
});

test("the drawer shows each channel's logo from the home server, a dark one white, and the name where there is none", async ({
  page,
}) => {
  const logos = logoResponses(page);

  await page.goto(harness.link);
  await expectWatching(page, channelAt(harness, 0));
  const drawer = await openChannels(page);

  for (const channel of [light, dark]) {
    const image = await logoImage(drawer, channel);
    await expect(image).toHaveAttribute(
      "src",
      new RegExp(
        `^${escaped(`${harness.homeServer.url}/logos/${channel.logo.id}.png?`)}`,
      ),
    );
    // Only a dark logo is whitened. The fake's is a navy block, drawn white
    // on the black drawer.
    if (channel === dark) {
      expect(await whitest(page, image)).toBeGreaterThan(240);
    } else {
      await expect(image).not.toHaveAttribute("data-dark");
    }
  }

  // The name stands in the logo's place, and no image is asked for.
  const box = channelRow(drawer, none).locator("[data-logo]");
  await expect(box).toHaveText(none.name);
  await expect(box.locator("img")).toHaveCount(0);

  // Every logo the page asked for carried the passcode, and was let in.
  expect(logos.length).toBeGreaterThanOrEqual(2);
  for (const { url, status } of logos) {
    expect(url.searchParams.get("passcode"), url.href).toBe(harness.passcode);
    expect(status, url.href).toBe(200);
  }
});

test("with a wrong passcode the page is private and no logo is let out", async ({
  page,
}) => {
  const logos = logoResponses(page);
  const wrong = encodeURIComponent(`${harness.passcode}x`);

  await page.goto(`${harness.site}/?passcode=${wrong}`);
  await expect(privateHeading(page)).toBeVisible();

  // Even at the address of a logo the home server has.
  const asked = await page.request.get(
    `${harness.homeServer.url}/logos/${light.logo.id}.png?passcode=${wrong}`,
  );
  expect(asked.status()).toBe(401);

  expect(logos.filter(({ status }) => status < 400)).toEqual([]);
});

/**
 * The channels the home server lists, once it has a copy of both a light and
 * a dark logo. The logos are fetched after the guide, which is all the
 * harness waits for.
 */
async function listedOnceLogosArrive(): Promise<Listed[]> {
  let listed: Listed[] = [];
  await expect
    .poll(
      async () => {
        const answer = await answers(`${harness.homeServer.url}/channels`, {
          headers: bearer(harness.passcode),
        });
        if (!answer) return false;
        ({ channels: listed } = (await answer.json()) as {
          channels: Listed[];
        });
        return !!withLogo(listed, false) && !!withLogo(listed, true);
      },
      {
        message: "The home server lists a light and a dark logo",
        timeout: 30_000,
      },
    )
    .toBe(true);
  return listed;
}

/**
 * Every logo the home server has answered the page with from now on, with
 * its status. The list grows as the page asks.
 */
function logoResponses(page: Page): { url: URL; status: number }[] {
  const answered: { url: URL; status: number }[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin !== harness.homeServer.url) return;
    if (!url.pathname.startsWith("/logos/")) return;
    answered.push({ url, status: response.status() });
  });
  return answered;
}

/**
 * A channel's logo in the drawer, once it has loaded. The drawer loads only
 * the logos in view, so its row is brought into view first.
 */
async function logoImage(drawer: Locator, channel: Channel): Promise<Locator> {
  const row = channelRow(drawer, channel);
  await row.scrollIntoViewIfNeeded();
  const image = row.locator("[data-logo] img");
  await expect
    .poll(
      () =>
        image.evaluate(
          (element: HTMLImageElement) =>
            element.complete && element.naturalWidth > 0,
        ),
      { message: `The logo of ${channel.number} loads` },
    )
    .toBe(true);
  return image;
}
