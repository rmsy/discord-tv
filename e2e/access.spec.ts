import { expect, test } from "@playwright/test";
import { channelAt, useHarness } from "./helpers/harness";
import { expectTuning, privateHeading, watchRequests } from "./helpers/page";

// The two ways the page cannot show TV: a link that does not let the viewer
// in (A3), and a home server that is not there (A4). And what a link that
// lets the viewer in leaves in the address bar.

const harness = useHarness();

test("a link without the passcode, or with a wrong one, says the site is private and asks for nothing", async ({
  page,
}) => {
  const watched = watchRequests(page, harness.homeServer.url);

  // None, and one that starts like it and is not it.
  const wrong = encodeURIComponent(`${harness.passcode}x`);
  for (const link of [harness.site, `${harness.site}/?passcode=${wrong}`]) {
    await page.goto(link);
    await expect(privateHeading(page)).toBeVisible();
    // Nowhere to type a passcode.
    await expect(page.getByRole("textbox")).toHaveCount(0);
  }

  expect(watched).toEqual([]);
});

test("the address bar loses the passcode once the page opens, and the address left opens again", async ({
  page,
}) => {
  const first = channelAt(harness, 0);
  const passcode = `passcode=${encodeURIComponent(harness.passcode)}`;

  // Both forms a friend may have been sent, with more beside the query's.
  for (const [link, left] of [
    [`/#${passcode}`, "/"],
    [`/?a=1&${passcode}#b`, "/?a=1#b"],
  ] as const) {
    // From elsewhere, so a link that differs only after "#" opens afresh.
    await page.goto("about:blank");
    await page.goto(`${harness.site}${link}`);
    await expectTuning(page, first);
    await expect(page).toHaveURL(`${harness.site}${left}`);
  }

  // The address left opens again with the passcode the browser kept.
  await page.reload();
  await expectTuning(page, first);
});

test("with the home server off the page names who to ask, and Check now finds it back", async ({
  page,
}) => {
  // Whoever the site's own settings name: CONTACT_NAME in site/wrangler.jsonc.
  const { contactName } = (await (
    await fetch(`${harness.site}/config`)
  ).json()) as { contactName: string };
  const first = channelAt(harness, 0);

  await harness.homeServer.stop();
  await page.goto(harness.link);
  await expect(
    page.getByRole("heading", { name: "The TV is off right now" }),
  ).toBeVisible();
  await expect(
    page.getByText(`Feel free to reach out to ${contactName}.`),
  ).toBeVisible();

  await harness.homeServer.start();
  // The page also checks by itself every 30 seconds. "Check now" asks at
  // once.
  const checked = page.waitForRequest(
    (request) => request.url() === `${harness.homeServer.url}/channels`,
    { timeout: 5_000 },
  );
  await page.getByRole("button", { name: "Check now" }).click();
  await checked;
  // Let in, and on the way to the channel.
  await expectTuning(page, first);
});
