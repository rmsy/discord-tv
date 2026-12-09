import { expect, test, type Page } from "@playwright/test";
import { useHarness } from "./helpers/harness";
import { expectTuning, watchRequests } from "./helpers/page";

// The two ways the page cannot show TV: a link that does not let the viewer
// in (A3), and a home server that is not there (A4).

const harness = useHarness();

/** The whole page when the home server will not let the viewer in. */
const privateHeading = (page: Page) =>
  page.getByRole("heading", { name: "Sorry, Discord TV is private." });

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

test("with the home server off the page names who to ask, and Check now finds it back", async ({
  page,
}) => {
  // Whoever the site's own settings name: CONTACT_NAME in site/wrangler.jsonc.
  const { contactName } = (await (
    await fetch(`${harness.site}/config`)
  ).json()) as { contactName: string };
  const [first] = harness.channels;
  if (!first) throw new Error("The home server lists no channels");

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
