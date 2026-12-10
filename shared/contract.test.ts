import { describe, expect, test } from "vitest";
import { z } from "zod";
import * as contract from "./index";
import { sessionId, streamTracks, watchResponses } from "./fixtures";
import {
  channelSchema,
  errorResponseSchema,
  errorStatus,
  guideQuerySchema,
  heartbeatRequestSchema,
  leaveRequestSchema,
  logoUrl,
  siteConfigSchema,
  watchRequestSchema,
} from "./index";

const programme = {
  title: "Friday Night Football",
  subtitle: null,
  startsAt: 1000,
  endsAt: 2000,
};
const watchResponse = watchResponses.joined;
const clock = {
  serverTime: watchResponse.serverTime,
  targetDelayMs: watchResponse.targetDelayMs,
};
const [track] = streamTracks.several.audio;

/** For every schema in the contract, payloads it must refuse. */
const refused: Record<string, unknown[]> = {
  timestampSchema: [-1, 1.5, "1000", null],
  channelNumberSchema: ["", "7.", ".1", "7.1.2", "WDTV", 7.1],
  channelLogoSchema: [
    {},
    { id: "wdtv" },
    { id: "", dark: false },
    { id: "logos/wdtv", dark: false },
    { id: "../wdtv", dark: false },
    { id: "wdtv.png", dark: false },
    { id: "wd tv", dark: false },
    { id: "wdtv", dark: "no" },
  ],
  channelSchema: [
    { number: "7.1" },
    { number: "seven", name: "WDTV", logo: null },
    { number: "7.1", name: "WDTV" },
    { number: "7.1", name: "WDTV", logo: "wdtv" },
    { number: "7.1", name: "WDTV", logo: { id: "wd/tv", dark: false } },
  ],
  programmeSchema: [
    { ...programme, title: "" },
    { ...programme, endsAt: programme.startsAt },
    { ...programme, subtitle: undefined },
  ],
  nowNextSchema: [{ now: programme }, { now: null, next: "Postgame Report" }],
  channelNowNextSchema: [
    { number: "7.1", name: "WDTV", logo: null, now: null },
    { number: "7.1", name: "WDTV", now: null, next: null },
  ],
  channelsResponseSchema: [
    {},
    { channels: [{ number: "7.1" }] },
    { channels: [{ number: "7.1", name: "WDTV", now: null, next: null }] },
  ],
  guideQuerySchema: [
    { from: "2000", to: "1000" },
    { from: "soon", to: "later" },
    { from: "1000" },
    { from: "", to: "2000" },
    { from: null, to: "2000" },
    { from: "0x10", to: "2000" },
    { from: 1000, to: 2000 },
  ],
  guideChannelSchema: [{ number: "7.1" }, { number: "7.1", programmes: [{}] }],
  guideResponseSchema: [
    { from: 1000, to: 2000, channels: [] },
    { from: 1000, to: 2000, guideEndsAt: "never", channels: [] },
  ],
  sessionIdSchema: ["short", "has spaces in it, which it must not", 12345],
  watchRequestSchema: [
    {},
    { channel: "7.1", sessionId: "short" },
    { channel: "7.1", retry: {} },
    { channel: "7.1", retry: { asksInMs: 1.5 } },
  ],
  watchResponseSchema: [
    { ...watchResponse, playlistPath: "https://elsewhere.example/a.m3u8" },
    { ...watchResponse, sessionId: undefined },
    { ...watchResponse, targetDelayMs: 0 },
  ],
  heartbeatRequestSchema: [{ sessionId }, { sessionId, interacted: "yes" }],
  heartbeatResponseSchema: [
    clock,
    { ...clock, stillWatching: {} },
    { ...clock, serverTime: undefined, stillWatching: null },
  ],
  stillWatchingSchema: [{ asksAt: 2000 }, { asksAt: 2000, stopsAt: 2000 }],
  leaveRequestSchema: [{}, { sessionId: "short" }],
  captionTrackSchema: [{ ...track, label: "" }, { id: "cc1" }],
  audioTrackSchema: [{ ...track, id: "" }, { label: "English" }],
  streamTracksSchema: [{ captions: [], audio: [] }, { audio: [track] }],
  viewerCountsSchema: [{ "7.1": 0 }, { "7.1": 1.5 }, { WDTV: 3 }, [3]],
  availabilitySchema: [
    {},
    { anyChannel: false },
    { anyChannel: "yes" },
    { anyChannel: false, joinable: ["WDTV"] },
  ],
  pushedEventSchema: [
    { type: "snapshot", viewers: {} },
    { type: "viewers" },
    { type: "tuners", inUse: 3 },
  ],
  tuneFailureSchema: [
    { error: "all_tuners_busy" },
    { error: "unauthorized" },
    { error: "no_picture" },
  ],
  errorResponseSchema: [
    {},
    { error: "all_tuners_busy" },
    { error: "teapot" },
    { code: "unauthorized" },
  ],
  passcodeSchema: ["", null],
  drawerTabSchema: ["guide", null],
  rememberedSchema: [
    { lastChannel: null, volume: 2, favorites: [], drawerTab: null },
    { lastChannel: null, volume: 1, favorites: ["WDTV"], drawerTab: null },
    { volume: 1, favorites: [] },
  ],
  siteConfigSchema: [
    { contactName: "Isaac" },
    { contactName: "Isaac", homeServerUrl: "not an address" },
    { contactName: "Isaac", homeServerUrl: "javascript:alert(1)" },
  ],
};

const schemas = Object.entries<unknown>(contract).filter(
  (entry): entry is [string, z.ZodType] => entry[1] instanceof z.ZodType,
);

describe("every schema refuses a bad payload", () => {
  test("no schema is missing from this test", () => {
    expect(schemas.map(([name]) => name).sort()).toEqual(
      Object.keys(refused).sort(),
    );
  });

  describe.each(schemas)("%s", (name, schema) => {
    test.each(refused[name] ?? [])("refuses %j", (payload) => {
      expect(schema.safeParse(payload).success).toBe(false);
    });
  });
});

describe("a channel's logo (D33)", () => {
  const channel = { number: "7.1", name: "WDTV" };

  test.each([
    ["one with colours", { id: "AB12345", dark: false }],
    ["a dark one", { id: "great-2_b", dark: true }],
    ["none", null],
  ])("parses %s", (_case, logo) => {
    expect(channelSchema.parse({ ...channel, logo })).toEqual({
      ...channel,
      logo,
    });
  });

  test("has its address on the home server, with the passcode", () => {
    expect(logoUrl("https://home.example", "AB12345", "50% off")).toBe(
      "https://home.example/logos/AB12345.png?passcode=50%25%20off",
    );
  });
});

describe("the guide query", () => {
  test("reads the numbers out of a query string", () => {
    expect(guideQuerySchema.parse({ from: "1000", to: "2000" })).toEqual({
      from: 1000,
      to: 2000,
    });
  });
});

describe("the site's config", () => {
  test("takes a trailing slash off the home server's address", () => {
    expect(
      siteConfigSchema.parse({
        contactName: "Isaac",
        homeServerUrl: "http://localhost:8080/",
      }),
    ).toEqual({ contactName: "Isaac", homeServerUrl: "http://localhost:8080" });
  });
});

describe("error codes", () => {
  test("cover what the ticket names", () => {
    expect(Object.keys(errorStatus)).toEqual(
      expect.arrayContaining([
        "unauthorized",
        "all_tuners_busy",
        "no_signal",
        "tune_failed",
        "unknown_channel",
      ]),
    );
  });

  test("each has a status that is an error", () => {
    for (const [code, status] of Object.entries(errorStatus)) {
      expect(
        errorResponseSchema.safeParse({ error: code, joinable: [] }),
      ).toMatchObject({ success: true });
      expect(status).toBeGreaterThanOrEqual(400);
    }
    expect(errorStatus.unauthorized).toBe(401);
  });

  test("all tuners busy lists the channels that can be joined", () => {
    expect(
      errorResponseSchema.parse({
        error: "all_tuners_busy",
        joinable: ["7.1", "5.1"],
      }),
    ).toEqual({ error: "all_tuners_busy", joinable: ["7.1", "5.1"] });
  });
});

describe("what the contract must never carry", () => {
  test("nothing in it is about tuners (D5)", () => {
    const wire = schemas.map(([, schema]) =>
      z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }),
    );
    const properties = JSON.stringify(wire).match(/"[^"]*":/g) ?? [];
    expect(properties.length).toBeGreaterThan(100);
    expect(
      properties.filter((name) => /tuner|slot|capacity/i.test(name)),
    ).toEqual([]);
  });

  test("a viewer is a random session id and nothing else (A5)", () => {
    expect(Object.keys(watchRequestSchema.shape)).toEqual([
      "channel",
      "sessionId",
      "retry",
    ]);
    expect(Object.keys(heartbeatRequestSchema.shape)).toEqual([
      "sessionId",
      "interacted",
    ]);
    expect(Object.keys(leaveRequestSchema.shape)).toEqual(["sessionId"]);
  });

  test("anything else a page sends about a viewer is dropped", () => {
    expect(
      watchRequestSchema.parse({ channel: "7.1", name: "Sam", sessionId }),
    ).toEqual({ channel: "7.1", sessionId });
    expect(
      heartbeatRequestSchema.parse({
        sessionId,
        interacted: true,
        userAgent: "a browser",
      }),
    ).toEqual({ sessionId, interacted: true });
  });
});
