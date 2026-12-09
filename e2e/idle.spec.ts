import { expect, test } from "@playwright/test";
import { useHarness } from "./helpers/harness";
import { channelDrawer, expectPictureMoving } from "./helpers/page";

// "Still watching?" (T6), minutes shortened to seconds. The page hears of
// it in a heartbeat, one every 10 seconds, so the question is up by the
// first heartbeat and the stream runs a few seconds after that.

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const harness = useHarness({
  homeServer: { IDLE_TIMEOUT_MS: "5000", IDLE_GRACE_MS: "12000" },
});

test("Still watching? keeps the stream on when answered, and stops it when not", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const [first] = harness.channels;
  if (!first) throw new Error("The home server lists no channels");

  // Nothing here moves the mouse or presses a key until the question. The
  // idle time runs from the channel being ready, when the page says "Live",
  // not from the picture moving a few seconds later.
  await page.goto(harness.link);
  await expect(
    page.getByText(new RegExp(`^Live\\s*${escaped(first.number)} `)),
  ).toBeVisible({ timeout: 60_000 });

  const asked = page.getByRole("dialog", { name: "Still watching?" });
  await expect(asked).toBeVisible({ timeout: 20_000 });
  await asked.getByRole("button", { name: "Keep watching" }).click();
  await expect(asked).toBeHidden();
  await expectPictureMoving(page);

  // Asked again, as nothing has been touched since. Nobody answers.
  await expect(asked).toBeVisible({ timeout: 20_000 });
  await expect(asked).toBeHidden({ timeout: 20_000 });
  // Nothing is on: the page offers the channels.
  await expect(channelDrawer(page)).toBeVisible();

  // The home server let go of the channel, and of its tuner.
  await expect
    .poll(
      async () =>
        (
          (await harness.device.control("tuners")) as { VctNumber?: string }[]
        ).filter(({ VctNumber }) => VctNumber !== undefined),
      { timeout: 20_000 },
    )
    .toEqual([]);
});
