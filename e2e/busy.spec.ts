import { expect, test, type Page } from "@playwright/test";
import { bearer, useHarness, type Channel } from "./helpers/harness";
import {
  channelRow,
  expectWatching,
  openChannels,
  watchRequests,
} from "./helpers/page";

// The channels that cannot be had: every tuner busy (T3), no signal and a
// failed tune (T7). The fake device is told which.

const harness = useHarness();

// Each test tunes two or three channels.
test.describe.configure({ timeout: 120_000 });

/** The channel at this place in the home server's list. */
function channel(index: number): Channel {
  const found = harness.channels[index];
  if (!found)
    throw new Error(`The home server lists ${index} channels or fewer`);
  return found;
}

/** "9.1 isn't available right now", over the page. */
const unavailable = (page: Page, { number }: Channel) =>
  page.getByRole("dialog", { name: `${number} isn't available right now` });

/**
 * A friend watching somewhere else, as the contract has a page do it: the
 * channel is on at home for as long as they keep their heartbeat going.
 */
async function friendWatches({ number }: Channel) {
  const { url } = harness.homeServer;
  const headers = {
    ...bearer(harness.passcode),
    "Content-Type": "application/json",
  };
  const answer = await fetch(`${url}/watch`, {
    method: "POST",
    headers,
    body: JSON.stringify({ channel: number }),
  });
  expect(answer.status, await answer.clone().text()).toBe(200);
  const { sessionId, heartbeatIntervalMs } = (await answer.json()) as {
    sessionId: string;
    heartbeatIntervalMs: number;
  };
  const body = JSON.stringify({ sessionId });
  const beating = setInterval(() => {
    void fetch(`${url}/watch/heartbeat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId, interacted: true }),
    }).catch(() => {});
  }, heartbeatIntervalMs);
  return async () => {
    clearInterval(beating);
    // A home server that has gone has nobody on.
    await fetch(`${url}/watch/leave`, { method: "POST", headers, body }).catch(
      () => {},
    );
  };
}

test("with every tuner busy a channel that is off cannot be had, and one that is on can be joined", async ({
  page,
}) => {
  const [own, friends, off] = [channel(0), channel(1), channel(2)];
  // A friend's channel and this page's, tuned side by side, and the TV at
  // home takes every tuner left.
  const friend = friendWatches(friends);
  // Seen in `finally`, whichever fails first.
  void friend.catch(() => {});
  try {
    await page.goto(harness.link);
    await expectWatching(page, own);
    await friend;
    const tuners = (await harness.device.control("tuners")) as unknown[];
    // Two are this page's and the friend's.
    for (let taken = 2; taken < tuners.length; taken += 1) {
      await harness.device.control("useAtHome", channel(taken + 1).number);
    }

    // The drawer still offers it, and the home server says no.
    let drawer = await openChannels(page);
    await channelRow(drawer, off).click();
    const prompt = unavailable(page, off);
    await expect(prompt).toBeVisible();
    await expect(
      prompt.getByText("You can join a channel that is already on."),
    ).toBeVisible();
    // The page's own channel first, then the friend's.
    const rows = prompt.getByRole("button", { name: /^\d+\.\d+ / });
    await expect(rows).toHaveText([
      new RegExp(`^${own.number}`),
      new RegExp(`^${friends.number}`),
    ]);
    // The page's own and the friend's each have one viewer on them.
    await expect(rows.nth(0)).toContainText("1 watching, you are here");
    await expect(rows.nth(1)).toContainText("1 watching");

    await rows.nth(1).click();
    await expectWatching(page, friends);

    // Both are counted on the friend's channel now.
    drawer = await openChannels(page);
    await expect(channelRow(drawer, friends)).toContainText("2 watching");
  } finally {
    await friend.then(
      (leave) => leave(),
      () => {},
    );
  }
});

test("no signal and a failed tune each say the channel is not available", async ({
  page,
}) => {
  const [first, next] = [channel(0), channel(1)];
  const watched = watchRequests(page, harness.homeServer.url);

  // The channel the page opens on has no signal, so there is nothing on.
  await harness.device.control("setReception", first.number, "no-signal");
  await page.goto(harness.link);
  const noSignal = unavailable(page, first);
  await expect(noSignal).toBeVisible();
  await expect(
    noSignal.getByRole("button", { name: "Channels", exact: true }),
  ).toBeVisible();

  // The signal is back, and trying again plays it.
  await harness.device.control("setReception", first.number, "ok");
  await noSignal.getByRole("button", { name: "Try again" }).click();
  await expectWatching(page, first);

  // Another channel cannot be tuned. The page stays on the one it had.
  await harness.device.control("setReception", next.number, "tune-failed");
  const drawer = await openChannels(page);
  await channelRow(drawer, next).click();
  const tuneFailed = unavailable(page, next);
  await expect(tuneFailed).toBeVisible();
  await expect(
    tuneFailed.getByRole("button", { name: `Try ${next.number} again` }),
  ).toBeVisible();
  await tuneFailed
    .getByRole("button", { name: `Stay on ${first.number}` })
    .click();
  await expect(tuneFailed).toBeHidden();
  await expectWatching(page, first);
  expect(watched).toEqual([first.number, first.number, next.number]);
});
