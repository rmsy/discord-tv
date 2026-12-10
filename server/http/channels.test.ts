import { errorStatus, routes, type ChannelsResponse } from "@discord-tv/shared";
import { errorResponses, MINUTE } from "@discord-tv/shared/fixtures";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
  filterLineup,
  nowAndNext,
  type DeviceLineupEntry,
  type Guide,
} from "../core";
import { fixture } from "../testing";
import { FakeClock } from "../testing/fake-clock";
import { startTestServer, type TestServer } from "../testing/harness";
import { soon } from "../testing/wait";

/** When the fake's guide was downloaded, so its programmes are on now. */
const GUIDE_TIME = Date.UTC(2026, 11, 8, 5, 44);

/** Read from the fixture, apart from the server, to check its list by. */
const WATCHABLE = filterLineup(
  JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[],
);

let server: TestServer;
let guide: Guide;
beforeAll(async () => {
  server = await startTestServer({ clock: new FakeClock(GUIDE_TIME) });
  // The download starts with the server and is not waited for, and nor are
  // the logos after it. Five of the guide's channels have one that shows.
  guide = await vi.waitFor(() => {
    const downloaded = server.runtime.state.guide;
    if (Object.keys(downloaded?.logos ?? {}).length < 5) {
      throw new Error("No guide or logos yet");
    }
    return downloaded as Guide;
  }, 10_000);
}, 120_000);
afterAll(() => server.stop());

/** The answer as sent, unparsed, so a field the contract lacks would show. */
async function channels(): Promise<unknown> {
  const response = await server.fetch(routes.channels);
  expect(response.status).toBe(200);
  return response.json();
}

/** What the answer should be: the fixture's channels, with core's titles. */
const expected = (listed = WATCHABLE): ChannelsResponse => ({
  channels: listed.map(({ number, name }) => ({
    number,
    name,
    logo: guide.logos?.[number] ?? null,
    ...nowAndNext(guide, number, server.clock.now()),
  })),
});

const hasGuideData = (number: string): boolean =>
  (guide.programmes[number] ?? []).length > 0;

test("lists every channel a friend can watch, in order, with now and next, and nothing more", async () => {
  const response = await server.fetch(routes.channels);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  // Exactly: no codec, no tuner count, no viewers.
  expect(await response.json()).toEqual(expected());
  expect(WATCHABLE).toHaveLength(85);
});

test("the fixture has channels with guide data, without, and hidden ones with", () => {
  const numbers = WATCHABLE.map(({ number }) => number);
  expect(numbers.filter(hasGuideData)).not.toEqual([]);
  expect(numbers.filter((number) => !hasGuideData(number))).not.toEqual([]);
  // A protected channel is in the guide and is still not listed.
  expect(
    Object.keys(guide.programmes).filter((number) => !numbers.includes(number)),
  ).not.toEqual([]);
});

test("names each channel's logo, and null for one without (D33)", async () => {
  const answer = (await channels()) as ChannelsResponse;
  const logo = (number: string) =>
    answer.channels.find((channel) => channel.number === number)?.logo;
  const light = {
    id: expect.stringMatching(/^US19616-[0-9a-f]{10}$/) as string,
    dark: false,
  };
  expect(logo("4.1")).toEqual(light);
  expect(logo("11.2")).toEqual({
    id: expect.stringMatching(/^US91694-[0-9a-f]{10}$/) as string,
    dark: true,
  });
  // Two channels with one icon share it.
  expect(logo("27.5")).toEqual(logo("29.6"));
  expect(logo("27.5")).toMatchObject({ dark: false });
  // The fake's logo for 2.1 shows nothing, and 5.1 is not in the guide.
  expect(logo("2.1")).toBeNull();
  expect(logo("5.1")).toBeNull();
});

test("a channel with no guide data has no titles", async () => {
  const answer = (await channels()) as ChannelsResponse;
  const without = answer.channels.filter(({ number }) => !hasGuideData(number));
  expect(without).not.toEqual([]);
  for (const channel of without) {
    expect(channel).toMatchObject({ now: null, next: null });
  }
});

test("follows the server's clock", async ({ onTestFinished }) => {
  // One whose next programme starts as the one on now ends.
  const channel = expected().channels.find(
    ({ now, next }) => now && next && next.startsAt === now.endsAt,
  );
  if (!channel?.next) throw new Error("The fixture has no such channel");
  // The move starts the reads that come due on the way, the lineup's among
  // them, and one still on its way could land in a later test and undo the
  // list it sets. Each sets its next timer only once it is back.
  const timers = server.clock.pending;
  // Longer than the wait, so that a wait that fails says how.
  onTestFinished(
    () => soon(() => expect(server.clock.pending).toBe(timers)),
    15_000,
  );
  server.clock.advance(channel.next.startsAt - server.clock.now() + MINUTE);
  const answer = (await channels()) as ChannelsResponse;
  expect(
    answer.channels.find(({ number }) => number === channel.number)?.now,
  ).toEqual(channel.next);
  expect(answer).toEqual(expected());
});

test("follows the registry's list, not the device's lineup", async ({
  onTestFinished,
}) => {
  const kept = server.runtime.state.channels;
  onTestFinished(() => server.runtime.set({ channels: kept }));
  server.runtime.set({ channels: kept.slice(0, 2) });
  expect(await channels()).toEqual(expected(kept.slice(0, 2)));
});

test("before any guide, lists every channel without titles", async ({
  onTestFinished,
}) => {
  onTestFinished(() => server.runtime.set({ guide }));
  server.runtime.set({ guide: null });
  expect(await channels()).toEqual({
    channels: WATCHABLE.map(({ number, name }) => ({
      number,
      name,
      logo: null,
      now: null,
      next: null,
    })),
  });
});

test("is refused without the passcode", async () => {
  const response = await server.fetch(routes.channels, { passcode: null });
  expect(response.status).toBe(errorStatus.unauthorized);
  expect(await response.json()).toEqual(errorResponses.unauthorized);
});
