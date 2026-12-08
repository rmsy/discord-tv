import {
  errorStatus,
  routes,
  type GuideResponse,
  type Programme,
} from "@discord-tv/shared";
import { errorResponses, HOUR } from "@discord-tv/shared/fixtures";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { filterLineup, type DeviceLineupEntry, type Guide } from "../core";
import { fixture } from "../testing";
import { FakeClock } from "../testing/fake-clock";
import { startTestServer, type TestServer } from "../testing/harness";

/** When the fake's guide was downloaded, so its programmes are on now. */
const GUIDE_TIME = Date.UTC(2026, 11, 8, 5, 44);
/** Midnight in Chicago, inside the fake's programmes. */
const MIDNIGHT = Date.UTC(2026, 11, 8, 6, 0);
const DAY = 24 * HOUR;

/** Read from the fixture, apart from the server, to check its rows by. */
const WATCHABLE = filterLineup(
  JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[],
).map(({ number }) => number);

let server: TestServer;
let guide: Guide;
beforeAll(async () => {
  server = await startTestServer({ clock: new FakeClock(GUIDE_TIME) });
  // The download starts with the server and is not waited for.
  guide = await vi.waitFor(() => {
    const downloaded = server.runtime.state.guide;
    if (!downloaded) throw new Error("No guide yet");
    return downloaded;
  }, 10_000);
}, 120_000);
afterAll(() => server.stop());

const ask = (query: string): Promise<Response> =>
  server.fetch(`${routes.guide}${query}`);

/** The answer as sent, unparsed, so a field the contract lacks would show. */
async function window(from: number, to: number): Promise<GuideResponse> {
  const response = await ask(`?from=${from}&to=${to}`);
  expect(response.status).toBe(200);
  return (await response.json()) as GuideResponse;
}

const rowOf = (answer: GuideResponse, number: string): Programme[] =>
  answer.channels.find((row) => row.number === number)?.programmes ?? [];

/** Every programme of a channel a friend can watch, with the channel. */
const everyProgramme = (): [string, Programme][] =>
  WATCHABLE.flatMap((number) =>
    (guide.programmes[number] ?? []).map((programme): [string, Programme] => [
      number,
      programme,
    ]),
  );

/** Where the listed channels' data ends, worked out apart from core. */
const listedEnd = (): number =>
  Math.max(...everyProgramme().map(([, programme]) => programme.endsAt));

/**
 * What the answer should be: a row per fixture channel, with every
 * programme on at some point in the window, worked out apart from core.
 */
const expected = (from: number, to: number): GuideResponse => ({
  from,
  to,
  guideEndsAt: listedEnd(),
  channels: WATCHABLE.map((number) => ({
    number,
    programmes: (guide.programmes[number] ?? []).filter(
      (programme) => programme.startsAt < to && programme.endsAt > from,
    ),
  })),
});

test("has a row for each channel of /channels, in order, and nothing more", async () => {
  const response = await ask(`?from=${GUIDE_TIME}&to=${GUIDE_TIME + HOUR}`);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  // Exactly: nothing about tuners or viewers.
  expect(await response.json()).toEqual(
    expected(GUIDE_TIME, GUIDE_TIME + HOUR),
  );
  const listed = (await (await server.fetch(routes.channels)).json()) as {
    channels: { number: string }[];
  };
  expect(WATCHABLE).toEqual(listed.channels.map(({ number }) => number));
  expect(WATCHABLE).toHaveLength(85);
});

describe("a window across midnight", () => {
  test("has every programme on in it, whole", async () => {
    const [from, to] = [MIDNIGHT - HOUR, MIDNIGHT + HOUR];
    expect(await window(from, to)).toEqual(expected(from, to));
  });

  test("splits into two days, each with what is on that day", async () => {
    const today = await window(GUIDE_TIME, MIDNIGHT);
    const tomorrow = await window(MIDNIGHT, MIDNIGHT + DAY);
    const programmes = everyProgramme();
    const endsAtMidnight = programmes.filter(([, p]) => p.endsAt === MIDNIGHT);
    const startsAtMidnight = programmes.filter(
      ([, p]) => p.startsAt === MIDNIGHT,
    );
    const across = programmes.filter(
      ([, p]) => p.startsAt < MIDNIGHT && p.endsAt > MIDNIGHT,
    );
    // The fixture has all three.
    for (const some of [endsAtMidnight, startsAtMidnight, across]) {
      expect(some).not.toEqual([]);
    }
    for (const [number, programme] of endsAtMidnight) {
      expect(rowOf(today, number)).toContainEqual(programme);
      expect(rowOf(tomorrow, number)).not.toContainEqual(programme);
    }
    for (const [number, programme] of startsAtMidnight) {
      expect(rowOf(today, number)).not.toContainEqual(programme);
      expect(rowOf(tomorrow, number)).toContainEqual(programme);
    }
    // Whole in both days.
    for (const [number, programme] of across) {
      expect(rowOf(today, number)).toContainEqual(programme);
      expect(rowOf(tomorrow, number)).toContainEqual(programme);
    }
  });
});

test("a channel with no guide data has a row with no programmes", async () => {
  const answer = await window(GUIDE_TIME, GUIDE_TIME + HOUR);
  const without = WATCHABLE.filter(
    (number) => (guide.programmes[number] ?? []).length === 0,
  );
  expect(without).not.toEqual([]);
  for (const number of without) {
    expect(answer.channels).toContainEqual({ number, programmes: [] });
  }
});

test("a window past the guide's end has empty rows, and says where it ended", async () => {
  const end = listedEnd();
  const answer = await window(end, end + DAY);
  expect(answer).toEqual(expected(end, end + DAY));
  for (const row of answer.channels) expect(row.programmes).toEqual([]);
});

test("where the guide ends counts only the listed channels", async ({
  onTestFinished,
}) => {
  const [hidden] = Object.keys(guide.programmes).filter(
    (number) => !WATCHABLE.includes(number),
  );
  if (!hidden) throw new Error("The fixture's guide has no hidden channel");
  const startsAt = listedEnd();
  onTestFinished(() => server.runtime.set({ guide }));
  server.runtime.set({
    guide: {
      ...guide,
      programmes: {
        ...guide.programmes,
        [hidden]: [
          { title: "Later", subtitle: null, startsAt, endsAt: startsAt + DAY },
        ],
      },
    },
  });
  const answer = await window(GUIDE_TIME, GUIDE_TIME + HOUR);
  expect(answer.guideEndsAt).toBe(startsAt);
});

test("before any guide, every row is empty and the guide has no end", async ({
  onTestFinished,
}) => {
  onTestFinished(() => server.runtime.set({ guide }));
  server.runtime.set({ guide: null });
  expect(await window(GUIDE_TIME, GUIDE_TIME + HOUR)).toEqual({
    from: GUIDE_TIME,
    to: GUIDE_TIME + HOUR,
    guideEndsAt: null,
    channels: WATCHABLE.map((number) => ({ number, programmes: [] })),
  });
});

describe("a window the contract does not have", () => {
  test.each([
    ["no window", ""],
    ["no end", `?from=${GUIDE_TIME}`],
    ["an end before the start", `?from=${GUIDE_TIME}&to=${GUIDE_TIME - 1}`],
    ["an empty window", `?from=${GUIDE_TIME}&to=${GUIDE_TIME}`],
    ["a date", `?from=2026-12-08&to=2026-12-09`],
    ["a negative time", `?from=-1&to=${GUIDE_TIME}`],
    ["a fraction", `?from=${GUIDE_TIME}.5&to=${GUIDE_TIME + HOUR}`],
  ])("is refused: %s", async (_, query) => {
    const response = await ask(query);
    expect(response.status).toBe(errorStatus.bad_request);
    expect(await response.json()).toEqual(errorResponses.badRequest);
  });
});

test("is refused without the passcode", async () => {
  const response = await server.fetch(
    `${routes.guide}?from=${GUIDE_TIME}&to=${GUIDE_TIME + HOUR}`,
    { passcode: null },
  );
  expect(response.status).toBe(errorStatus.unauthorized);
  expect(await response.json()).toEqual(errorResponses.unauthorized);
});
