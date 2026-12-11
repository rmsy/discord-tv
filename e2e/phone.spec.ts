import { expect, test, type Locator, type Page } from "@playwright/test";
import { channelAt, useHarness, type Channel } from "./helpers/harness";
import { channelsByCodec } from "./helpers/lineup";
import {
  channelDrawer,
  channelRow,
  channelStar,
  expectPictureMoving,
  expectWatching,
  picture,
  readPicture,
} from "./helpers/page";
import { seen } from "./helpers/seen";

// The live page on a phone (P6), held upright at 390 by 844 and turned
// sideways at 844 by 390, worked by touch: open the link, unmute, change
// channel from each list, the guide, the captions and audio sheet, and
// turning the phone with the picture playing on. CI runs it in WebKit, the
// engine of every browser on an iPhone, as well as in Chromium. A real
// iPhone is ticket 42's.

const harness = useHarness();

// Each test tunes five or six times.
test.describe.configure({ timeout: 180_000 });

const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

// A phone: worked by touch, so the page takes the phone layouts (D31).
test.use({ hasTouch: true, isMobile: true });

/** The channel the page opens on, and one with captions to change to. */
let first: Channel;
let withCaptions: Channel;

// After the harness's own, which fills it in.
test.beforeAll(async () => {
  first = channelAt(harness, 0);
  const ofCodec = await channelsByCodec(harness);
  const found = ofCodec("MPEG2").find(({ number }) => number !== first.number);
  if (!found)
    throw new Error("The fake device has no second channel with captions");
  withCaptions = found;
});

/**
 * Taps a control, as a viewer does. Sideways the controls fade over the
 * picture once the viewer is still, and a tap on the picture brings them
 * back (and, while they show, hides them).
 */
async function tapControl(page: Page, control: Locator) {
  // Not while they are only fading in: a tap then would hide them.
  const hidden = controlsLayer(page).and(
    page.locator('[data-controls="hidden"]'),
  );
  await expect(async () => {
    if (!(await seen(control)) && (await hidden.count()) > 0) {
      await picture(page).tap({ timeout: 1_000 });
    }
    await control.tap({ trial: true, timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await control.tap({ timeout: 5_000 });
}

const button = (within: Page | Locator, name: string) =>
  within.getByRole("button", { name, exact: true });

/**
 * Sideways, the layer of the controls over the picture, which says whether
 * they are asked to show in `data-controls`.
 */
const controlsLayer = (page: Page) =>
  page.locator("[data-controls]").filter({ has: button(page, "Guide") });

/** Opens the link and waits for the first channel to play. */
async function open(page: Page) {
  await page.goto(harness.link);
  await expectWatching(page, first);
}

/** The invitation to unmute takes a tap, and the sound comes on. */
async function unmute(page: Page) {
  await tapControl(page, button(page, "Tap to unmute"));
  await expect.poll(async () => (await readPicture(page)).muted).toBe(false);
}

/** Taps a channel's row in a list and waits for it to play. */
async function change(page: Page, list: Locator, channel: Channel) {
  await channelRow(list, channel).tap();
  await expectWatching(page, channel);
}

/** Picks a channel in the guide's Today tab. The guide closes on a pick. */
async function changeInGuide(page: Page, channel: Channel) {
  await tapControl(page, button(page, "Guide"));
  const guide = page.getByRole("dialog", { name: "Guide" });
  await expect(guide).toBeVisible();
  await expect(guide.getByRole("tab", { name: "Today" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await change(page, guide, channel);
  await expect(guide).toBeHidden();
}

/**
 * Opens the sheet of tracks, turns captions on and off, and closes it.
 * CC1 is listed once its first words arrive.
 */
async function captionsAndAudio(page: Page) {
  await tapControl(page, button(page, "Captions"));
  const sheet = page.getByRole("dialog", { name: "Captions and audio" });
  await expect(sheet).toBeVisible();
  const choice = (column: string, name: string) =>
    button(sheet.getByRole("group", { name: column }), name);
  await expect(
    sheet.getByRole("group", { name: "Audio" }).getByRole("button"),
  ).toHaveText(["English", "Spanish"]);

  await choice("Captions", "CC1").tap({ timeout: 15_000 });
  await expect(choice("Captions", "CC1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(sheet, "Done").tap();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/^TEST CAPTION \d\d$/).first()).toBeVisible({
    timeout: 15_000,
  });

  await tapControl(page, button(page, "Captions"));
  await choice("Captions", "Off").tap();
  await button(sheet, "Done").tap();
  await expect(page.getByText(/^TEST CAPTION \d\d$/)).toHaveCount(0);
}

/** Turns the phone, and the same picture plays on in the other layout. */
async function turn(page: Page, to: typeof UPRIGHT) {
  const before = await picture(page).elementHandle();
  await page.setViewportSize(to);
  // Upright, the channels are on the page; sideways, behind a button.
  const sideways = to.width > to.height;
  await expect(page.getByRole("tablist", { name: "Channels" })).toHaveCount(
    sideways ? 0 : 1,
  );
  await expectPictureMoving(page);
  expect(
    await picture(page).evaluate((video, old) => video === old, before),
  ).toBe(true);
}

test.describe("held upright", () => {
  test.use({ viewport: UPRIGHT });

  test("plays, unmutes, changes channel from each list, and turns", async ({
    page,
  }) => {
    await open(page);
    // The channels are on the page, under the picture.
    const list = page.getByRole("tabpanel");
    await expect(button(page, "Channels")).toHaveCount(0);
    await unmute(page);

    // All channels.
    await change(page, list, withCaptions);
    await captionsAndAudio(page);

    // Favorites: starred, then picked from its own tab.
    await channelStar(list, first).tap();
    await expect(channelStar(list, first)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("tab", { name: "Favorites" }).tap();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await change(page, list, first);

    await changeInGuide(page, withCaptions);

    // Turned sideways, the drawer changes channel, and back again.
    await turn(page, SIDEWAYS);
    await tapControl(page, button(page, "Channels"));
    const drawer = channelDrawer(page);
    await change(page, drawer, first);
    await turn(page, UPRIGHT);
    // Still unmuted.
    expect((await readPicture(page)).muted).toBe(false);
  });
});

test.describe("turned sideways", () => {
  test.use({ viewport: SIDEWAYS });

  test("plays, unmutes, changes channel from each list, and turns", async ({
    page,
  }) => {
    await open(page);
    await expect(page.getByRole("tablist", { name: "Channels" })).toHaveCount(
      0,
    );
    await unmute(page);

    // All channels, in the drawer.
    await tapControl(page, button(page, "Channels"));
    const drawer = channelDrawer(page);
    await expect(drawer).toBeVisible();
    await change(page, drawer, withCaptions);
    await captionsAndAudio(page);

    // Favorites.
    await tapControl(page, button(page, "Channels"));
    await channelStar(drawer, first).tap();
    await expect(channelStar(drawer, first)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await drawer.getByRole("tab", { name: "Favorites" }).tap();
    await expect(drawer.getByRole("listitem")).toHaveCount(1);
    await change(page, drawer, first);

    await changeInGuide(page, withCaptions);

    // Turned upright, the list on the page changes channel, and back again.
    await turn(page, UPRIGHT);
    await change(page, page.getByRole("tabpanel"), first);
    await turn(page, SIDEWAYS);
    expect((await readPicture(page)).muted).toBe(false);
  });

  test("a tap on the picture hides the controls, and the next brings them back", async ({
    page,
  }) => {
    await open(page);
    const guide = button(page, "Guide");
    const controls = controlsLayer(page);
    const state = () => controls.getAttribute("data-controls");
    // Hidden to start with, whether by a tap or by fading on their own.
    if ((await state()) === "shown") await picture(page).tap();
    await expect(controls).toHaveAttribute("data-controls", "hidden");

    // Before the tap: they cannot fade on their own sooner than 4.5 seconds
    // (`IDLE_MS`) after it.
    const shownAt = Date.now();
    await picture(page).tap();
    await expect(controls).toHaveAttribute("data-controls", "shown");
    await expect.poll(() => seen(guide)).toBe(true);
    await picture(page).tap();
    await expect(controls).toHaveAttribute("data-controls", "hidden");
    // So hidden by the tap, at once.
    expect(Date.now() - shownAt).toBeLessThan(4_500);
    await expect.poll(() => seen(guide)).toBe(false);

    await picture(page).tap();
    await expect(controls).toHaveAttribute("data-controls", "shown");

    // A tap on a control keeps them up.
    await button(page, "Tap to unmute").tap();
    await expect(button(page, "Mute")).toBeVisible();
    await expect(controls).toHaveAttribute("data-controls", "shown");

    // A tap on the dimmed page over the picture closes the sheet, and only
    // that: the controls stay.
    await tapControl(page, button(page, "Captions"));
    const sheet = page.getByRole("dialog", { name: "Captions and audio" });
    await expect(sheet).toBeVisible();
    await page.touchscreen.tap(SIDEWAYS.width / 2, 40);
    await expect(sheet).toBeHidden();
    await expect(controls).toHaveAttribute("data-controls", "shown");
  });
});
