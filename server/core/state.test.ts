import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fullChannels } from "@discord-tv/shared/fixtures";
import { describe, expect, test } from "vitest";
import {
  deviceDiscoverSchema,
  deviceLineupSchema,
  deviceStatusSchema,
} from "./state";

// What ticket 1 captured from the real device.
const captures = join(import.meta.dirname, "../testing/fixtures/device");
const capture = (name: string): unknown =>
  JSON.parse(readFileSync(join(captures, name), "utf8"));

describe("the device schemas accept what the real device sent", () => {
  test("discover.json", () => {
    const discover = deviceDiscoverSchema.parse(capture("discover.json"));
    expect(discover.TunerCount).toBe(4);
  });

  test.each(["lineup.json", "lineup-show-all-tuning.json"])("%s", (name) => {
    const lineup = deviceLineupSchema.parse(capture(name));
    expect(lineup).toHaveLength(98);
    expect(lineup.filter((channel) => channel.DRM)).toHaveLength(3);
    expect(lineup.filter((channel) => channel.HD)).toHaveLength(31);
  });

  test.each([
    "status-idle.json",
    "status-one-in-use.json",
    "status-all-in-use.json",
    "status-app-viewer.json",
    "status-ipv6-client.json",
    "status-just-tuned.json",
    "status-no-signal-attempt.json",
    "status-empty-frequency-attempt.json",
    "status-wrong-program-attempt.json",
  ])("%s", (name) => {
    const status = deviceStatusSchema.parse(capture(name));
    expect(status.map((tuner) => tuner.Resource)).toEqual([
      "tuner0",
      "tuner1",
      "tuner2",
      "tuner3",
    ]);
  });

  test("a tuner keeps fields the schema does not name", () => {
    const [tuner] = deviceStatusSchema.parse([
      { Resource: "tuner0", SomethingNew: 1 },
    ]);
    expect(tuner).toEqual({ Resource: "tuner0", SomethingNew: 1 });
  });
});

describe("the device schemas reject what the device never sends", () => {
  test("a discover reply with no tuner count", () => {
    expect(deviceDiscoverSchema.safeParse({ DeviceAuth: "x" }).success).toBe(
      false,
    );
  });

  test("a lineup channel with no number", () => {
    expect(
      deviceLineupSchema.safeParse([
        { GuideName: "KDTN-DT", VideoCodec: "MPEG2", URL: "http://x" },
      ]).success,
    ).toBe(false);
  });

  test("one channel with fields left out does not lose the lineup", () => {
    expect(
      deviceLineupSchema.parse([{ GuideNumber: "2.1", GuideName: "KDTN-DT" }]),
    ).toEqual([{ GuideNumber: "2.1", GuideName: "KDTN-DT" }]);
  });

  test("a tuner with no name", () => {
    expect(deviceStatusSchema.safeParse([{ VctNumber: "2.1" }]).success).toBe(
      false,
    );
  });
});

// Ticket 11's filter will give this same list. Until it exists, D7's rule is
// written out here.
test("the full lineup fixture is the 85 channels shown out of the 98 captured", () => {
  const lineup = deviceLineupSchema.parse(
    capture("lineup-show-all-tuning.json"),
  );
  const shown = lineup
    .filter(
      (channel) =>
        !channel.DRM &&
        channel.VideoCodec !== "HEVC" &&
        channel.AudioCodec !== "AC4" &&
        channel.Modulation !== "atsc3" &&
        channel.GuideName !== "Unknown",
    )
    .map((channel) => [channel.GuideNumber, channel.GuideName]);
  const fixture = fullChannels.channels.map(({ number, name }) => [
    number,
    name,
  ]);
  expect(fixture).toHaveLength(85);
  expect([...fixture].sort()).toEqual([...shown].sort());
});
