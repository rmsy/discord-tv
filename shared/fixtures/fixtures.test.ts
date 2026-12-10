import { describe, expect, test } from "vitest";
import type { z } from "zod";
import {
  channelsResponseSchema,
  errorResponseSchema,
  errorStatus,
  guideResponseSchema,
  type GuideResponse,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  leaveRequestSchema,
  pushedEventSchema,
  sessionIdSchema,
  siteConfigSchema,
  streamTracksSchema,
  tuneFailureSchema,
  viewerCountsSchema,
  watchRequestSchema,
  watchResponseSchema,
} from "../index";
import {
  designChannels,
  designGuide,
  errorResponses,
  fullChannels,
  fullGuide,
  heartbeatRequests,
  heartbeatResponses,
  HOUR,
  leaveRequest,
  MINUTE,
  NOW,
  pushedEvents,
  type Scene,
  scenes,
  sceneSchema,
  sessionId,
  siteConfig,
  streamTracks,
  tuneFailures,
  viewers,
  viewersWhenBusy,
  watchRequests,
  watchResponses,
} from "./index";

/** Parses, and comes out exactly as written: nothing dropped, nothing added. */
function expectToMatch(schema: z.ZodType, fixture: unknown): void {
  expect(schema.parse(fixture)).toEqual(fixture);
}

const sum = (counts: Record<string, number>): number =>
  Object.values(counts).reduce((total, count) => total + count, 0);

describe("every payload fixture matches its schema", () => {
  test.each<[string, z.ZodType, Record<string, unknown>]>([
    ["watch requests", watchRequestSchema, watchRequests],
    ["watch responses", watchResponseSchema, watchResponses],
    ["heartbeat requests", heartbeatRequestSchema, heartbeatRequests],
    ["heartbeat responses", heartbeatResponseSchema, heartbeatResponses],
    ["pushed events", pushedEventSchema, pushedEvents],
    ["tune failures", tuneFailureSchema, tuneFailures],
    ["error responses", errorResponseSchema, errorResponses],
    ["stream tracks", streamTracksSchema, streamTracks],
    ["guide windows, design channels", guideResponseSchema, designGuide],
    ["guide windows, full lineup", guideResponseSchema, fullGuide],
    ["channel lists", channelsResponseSchema, { designChannels, fullChannels }],
    ["viewer counts", viewerCountsSchema, { viewers, viewersWhenBusy }],
    ["the site's config", siteConfigSchema, { siteConfig }],
    ["the leave request", leaveRequestSchema, { leaveRequest }],
    ["the session id", sessionIdSchema, { sessionId }],
  ])("%s", (_name, schema, fixtures) => {
    expect(Object.keys(fixtures).length).toBeGreaterThan(0);
    for (const fixture of Object.values(fixtures)) {
      expectToMatch(schema, fixture);
    }
  });

  test("there is an error fixture for every code", () => {
    expect(
      Object.values(errorResponses)
        .map((response) => response.error)
        .sort(),
    ).toEqual(Object.keys(errorStatus).sort());
  });
});

const everyScene: [string, Scene][] = Object.entries(scenes);

describe("every scene matches the scene schema", () => {
  test.each(everyScene)("%s", (_name, scene) => {
    expectToMatch(sceneSchema, scene);
  });
});

describe("the scenes cover the design", () => {
  // Every screen in design/. This package cannot list the folder itself.
  const screens = [
    "Main.dc.html",
    "Muted-A.dc.html",
    "Player-idle.dc.html",
    "Channels-drawer.dc.html",
    "Guide-peek.dc.html",
    "Menu-captions-audio.dc.html",
    "Menu-watching.dc.html",
    "Prompt-still-watching.dc.html",
    "Prompt-channels-busy.dc.html",
    "Prompt-shortcuts.dc.html",
    "State-unauthorized.dc.html",
    "State-offline.dc.html",
    "State-tuning-4b.dc.html",
    "Phone-player.dc.html",
    "Phone-guide.dc.html",
    "Phone-menu.dc.html",
    "Phone-landscape.dc.html",
  ];

  test("every screen has one scene, and no scene names another", () => {
    const drawn = everyScene.flatMap(([, scene]) => scene.design);
    expect([...drawn].sort()).toEqual([...screens].sort());
  });
});

describe("every scene is consistent with itself", () => {
  test.each(everyScene)("%s", (_name, scene) => {
    if (scene.access !== "granted") return;
    const { picture, open, availability, failure, remembered } = scene;

    // Every channel a scene names is one it lists.
    const named = [
      picture?.channel,
      scene.tuning,
      failure?.channel,
      remembered.lastChannel,
      ...remembered.favorites,
      ...Object.keys(scene.viewers),
      ...(availability.anyChannel ? [] : availability.joinable),
      ...(failure?.error.error === "all_tuners_busy"
        ? failure.error.joinable
        : []),
    ].filter((number) => number != null);
    const listed = scene.channels.map((channel) => channel.number);
    expect(listed).toEqual(expect.arrayContaining(named));

    // The guide sheet has a row for every channel, in the same order.
    if (open?.panel === "guide") {
      expect(open.window.channels.map((row) => row.number)).toEqual(listed);
    }

    // The tracks in use are ones the stream carries.
    if (picture) {
      const ids = (tracks: { id: string }[]) => tracks.map(({ id }) => id);
      expect(ids(picture.tracks.audio)).toContain(picture.audioTrack);
      expect([null, ...ids(picture.tracks.captions)]).toContain(
        picture.captionTrack,
      );
    }

    // Once nothing else can be tuned, the channels with viewers are the
    // ones that can be joined.
    if (!availability.anyChannel) {
      expect(Object.keys(scene.viewers)).toEqual(availability.joinable);
    }

    // The list is on the tab last used, or on Favorites if there are any (D13).
    const opensOn = remembered.favorites.length > 0 ? "favorites" : "all";
    expect(scene.drawerTab).toBe(remembered.drawerTab ?? opensOn);
  });
});

test("only the still watching scene is asking, with 60 seconds to go", () => {
  const asking = everyScene.filter(
    ([, scene]) =>
      scene.access === "granted" &&
      scene.stillWatching !== null &&
      scene.stillWatching.asksAt <= scene.now,
  );
  expect(asking.map(([name]) => name)).toEqual(["stillWatching"]);
  const { now, stillWatching } = scenes.stillWatching;
  expect((stillWatching?.stopsAt ?? 0) - now).toBe(MINUTE);
});

// Keeps the fixtures to pairs the server can send: under D30 a track with no
// language is "Audio". The server's own labelling is tested where it writes
// the labels (ticket 17). A track tagged as several languages is "Audio"
// too, so "Audio" alone does not mean null.
test("every audio track with no language is called Audio", () => {
  for (const { audio } of Object.values(streamTracks)) {
    for (const { label, language } of audio) {
      if (language === null) expect(label).toBe("Audio");
    }
  }
});

describe("the design's channels read as the screens draw them", () => {
  const byNumber = Object.fromEntries(
    designChannels.channels.map((channel) => [channel.number, channel]),
  );

  test("seven channels, in order", () => {
    expect(
      designChannels.channels.map(({ number, name }) => [number, name]),
    ).toEqual([
      ["5.1", "WKLB"],
      ["7.1", "WDTV"],
      ["9.1", "WCGO"],
      ["11.1", "WPBT"],
      ["20.1", "WMOV"],
      ["26.3", "Retro"],
      ["32.1", "WNTH"],
    ]);
  });

  test("7.1 WDTV is on Friday Night Football until 10:00 PM", () => {
    expect(byNumber["7.1"]?.now).toEqual({
      title: "Friday Night Football",
      subtitle: "Harbor City at Lakeview",
      startsAt: NOW - 112 * MINUTE, // 7:00 PM
      endsAt: NOW + 68 * MINUTE, // 10:00 PM
    });
  });

  test.each([
    ["5.1", "City Desk Tonight", "Market Street", 8],
    ["7.1", "Friday Night Football", "Postgame Report", 68],
    ["9.1", "Trivia Night Live", "The Big Draw", 38],
    ["11.1", "Lake Country", "Concert Hall", 38],
    ["20.1", "The Long Road", "Midnight Train", 68],
    ["26.3", "The Late Bake", "Corner Shop", 8],
    ["32.1", "Northbound", "Trail Stories", 8],
  ])("%s is on %s, then %s in %i minutes", (number, now, next, minutes) => {
    expect(byNumber[number]?.now?.title).toBe(now);
    expect(byNumber[number]?.next?.title).toBe(next);
    expect(byNumber[number]?.next?.startsAt).toBe(NOW + minutes * MINUTE);
  });

  test("11.1 has no logo, and only 26.3's is dark", () => {
    for (const { number, logo } of designChannels.channels) {
      if (number === "11.1") expect(logo).toBeNull();
      else expect(logo?.dark, number).toBe(number === "26.3");
    }
  });

  test("five are watching, three of them on 7.1", () => {
    expect(sum(viewers)).toBe(5);
    expect(viewers["7.1"]).toBe(3);
  });
});

// That these are the channels ticket 1 captured from the real device is
// checked where the capture is, in server/core/lineup.test.ts.
describe("the full lineup", () => {
  test("has the 85 channels friends are shown", () => {
    expect(fullChannels.channels).toHaveLength(85);
  });

  test("is listed by number, as people read it", () => {
    const numbers = fullChannels.channels.map((channel) => channel.number);
    expect(numbers.slice(0, 3)).toEqual(["2.1", "2.2", "4.1"]);
    expect(numbers.indexOf("55.6")).toBeLessThan(numbers.indexOf("55.12"));
    expect(numbers.indexOf("8.9")).toBeLessThan(numbers.indexOf("11.1"));
    expect(numbers.at(-1)).toBe("68.8");
  });

  test("55.12 has no guide data, and every other channel has now and next", () => {
    for (const channel of fullChannels.channels) {
      const empty = channel.number === "55.12";
      expect(channel.now === null, channel.number).toBe(empty);
      expect(channel.next === null, channel.number).toBe(empty);
    }
    for (const day of Object.values(fullGuide)) {
      expect(day.channels).toHaveLength(85);
      const row = day.channels.find((channel) => channel.number === "55.12");
      expect(row?.programmes).toEqual([]);
    }
  });
});

describe("the full lineup's logos", () => {
  const logos = fullChannels.channels.map(({ logo }) => logo);

  test("every channel says whether it has one", () => {
    expect(logos).not.toContain(undefined);
  });

  test("four have none: three the guide gave none, and 55.12", () => {
    expect(
      fullChannels.channels
        .filter(({ logo }) => logo === null)
        .map(({ number }) => number),
    ).toEqual(["4.2", "21.3", "55.12", "58.2"]);
  });

  test("a few are dark, shared by every channel of a network", () => {
    expect(
      fullChannels.channels
        .filter(({ logo }) => logo?.dark)
        .map(({ number, logo }) => [number, logo?.id]),
    ).toEqual([
      ["4.4", "great"],
      ["5.2", "cozitv"],
      ["11.5", "charge"],
      ["23.2", "bounce"],
      ["33.4", "charge"],
      ["47.3", "charge"],
      ["47.5", "roar"],
      ["55.1", "west"],
    ]);
  });
});

describe("the guide windows", () => {
  const windows: [string, GuideResponse][] = [
    ...Object.entries(designGuide),
    ...Object.entries(fullGuide),
  ].map(([name, window], index) => [`${index} ${name}`, window]);

  test.each(windows)(
    "%s: programmes are in order, never overlap and touch the window",
    (_name, { from, to, channels }) => {
      for (const { programmes } of channels) {
        programmes.forEach((programme, index) => {
          expect(programme.startsAt).toBeLessThan(to);
          expect(programme.endsAt).toBeGreaterThan(from);
          const before = programmes[index - 1];
          if (before) expect(programme.startsAt).toBe(before.endsAt);
        });
      }
    },
  );

  test("today and tomorrow are full, and each row has programmes", () => {
    for (const day of [designGuide.today, designGuide.tomorrow]) {
      expect(day.guideEndsAt).toBeGreaterThan(day.to);
      for (const { programmes } of day.channels) {
        expect(programmes.at(-1)?.endsAt).toBeGreaterThanOrEqual(day.to);
      }
    }
  });

  test("tomorrow is a whole day", () => {
    expect(designGuide.tomorrow.to - designGuide.tomorrow.from).toBe(24 * HOUR);
    expect(designGuide.tomorrow.from).toBe(designGuide.today.to);
    expect(designGuide.dayAfter.from).toBe(designGuide.tomorrow.to);
  });

  test("the guide reaches 48 to 55 hours ahead and runs out the day after", () => {
    const { from, to, guideEndsAt, channels } = designGuide.dayAfter;
    expect(guideEndsAt).toBeGreaterThan(from);
    expect(guideEndsAt).toBeLessThan(to);
    for (const { programmes } of channels) {
      const end = programmes.at(-1)?.endsAt ?? 0;
      expect(end - NOW).toBeGreaterThanOrEqual(48 * HOUR);
      expect(end - NOW).toBeLessThanOrEqual(55 * HOUR);
    }
  });

  test("a day-old guide stops partway through tomorrow", () => {
    const { from, to, guideEndsAt, channels } = designGuide.tomorrowCutShort;
    expect(guideEndsAt).toBeGreaterThan(from);
    expect(guideEndsAt).toBeLessThan(to);
    for (const { programmes } of channels) {
      expect(programmes.length).toBeGreaterThan(0);
      expect(programmes.at(-1)?.endsAt).toBeLessThanOrEqual(guideEndsAt ?? 0);
    }
  });

  test("the first row of today is what the guide screen draws", () => {
    const [first] = designGuide.today.channels;
    const titles = first?.programmes.map((programme) => programme.title);
    expect(titles?.slice(0, 3)).toEqual([
      "City Desk Tonight",
      "Market Street",
      "Evening News at Ten",
    ]);
  });
});
