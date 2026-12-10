import { readFileSync } from "node:fs";
import { join } from "node:path";
import { channelSchema } from "@discord-tv/shared";
import { fullChannels } from "@discord-tv/shared/fixtures";
import { describe, expect, test } from "vitest";
import { filterLineup } from "./lineup";
import { deviceLineupSchema, type DeviceLineupEntry } from "./state";

// What ticket 1 captured from the real device.
const captures = join(import.meta.dirname, "../testing/fixtures/device");
const capture = (name: string): DeviceLineupEntry[] =>
  deviceLineupSchema.parse(
    JSON.parse(readFileSync(join(captures, name), "utf8")),
  );

const numbersOf = (channels: readonly { number: string }[]): string[] =>
  channels.map((channel) => channel.number);

/** A regular channel as the plain lineup sends it. */
const regular: DeviceLineupEntry = {
  GuideNumber: "7.1",
  GuideName: "WDTV",
  VideoCodec: "MPEG2",
  AudioCodec: "AC3",
  URL: "http://device.invalid:5004/auto/v7.1",
};

const withNumbers = (numbers: readonly string[]): DeviceLineupEntry[] =>
  numbers.map((GuideNumber) => ({ ...regular, GuideNumber }));

// The plain lineup has no modulation, so the codecs alone have to tell.
describe("the captured lineup", () => {
  const lineup = capture("lineup.json");
  const shown = filterLineup(lineup);
  const numbers = numbersOf(shown);

  test("98 channels go in and 85 come out", () => {
    expect(lineup).toHaveLength(98);
    expect(shown).toHaveLength(85);
  });

  test("82 are MPEG-2 and 3 are H.264", () => {
    const codecs = shown.map((channel) => channel.videoCodec);
    expect(codecs.filter((codec) => codec === "MPEG2")).toHaveLength(82);
    expect(codecs.filter((codec) => codec === "H264")).toHaveLength(3);
  });

  test("the regular channels in H.264 are kept", () => {
    expect(numbers).toEqual(expect.arrayContaining(["23.4", "23.5", "23.6"]));
  });

  test("the protected channels are hidden", () => {
    expect(numbers.filter((n) => /^(104|123|149)\.1$/.test(n))).toEqual([]);
  });

  // 133.1 has no DRM and 149.2 names no audio codec, so HEVC alone has to
  // hide them.
  test("the ATSC 3.0 channels without protection are hidden", () => {
    expect(numbers).not.toContain("133.1");
    expect(numbers).not.toContain("149.2");
  });

  test("the eight called Unknown are hidden", () => {
    expect(numbers.filter((n) => /^500[0-7]$/.test(n))).toEqual([]);
  });

  test("every channel fits the contract but has no logo", () => {
    for (const channel of shown) {
      expect(channel).not.toHaveProperty("logo");
      expect(
        channelSchema.omit({ logo: true }).safeParse(channel).success,
      ).toBe(true);
    }
  });

  test("the list is the full lineup fixture, in its order", () => {
    expect(shown.map(({ number, name }) => ({ number, name }))).toEqual(
      fullChannels.channels.map(({ number, name }) => ({ number, name })),
    );
  });

  test("the order does not depend on the device's", () => {
    expect(filterLineup(lineup.toReversed())).toEqual(shown);
  });

  test("the lineup with tuning fields gives the same channels", () => {
    expect(filterLineup(capture("lineup-show-all-tuning.json"))).toEqual(shown);
  });
});

describe("a channel as friends see it", () => {
  test("carries its number, name, codec and whether it is HD", () => {
    expect(filterLineup([{ ...regular, HD: 1 }])).toEqual([
      {
        number: "7.1",
        name: "WDTV",
        videoCodec: "MPEG2",
        hd: true,
      },
    ]);
  });

  test("is not HD when the device leaves HD out", () => {
    expect(filterLineup([regular])).toEqual([
      {
        number: "7.1",
        name: "WDTV",
        videoCodec: "MPEG2",
        hd: false,
      },
    ]);
  });

  test.each<[string, Partial<DeviceLineupEntry>]>([
    ["leaves the codec out", { VideoCodec: undefined }],
    ["sends an empty codec", { VideoCodec: "" }],
  ])("has a null codec when the device %s", (_case, change) => {
    expect(filterLineup([{ ...regular, ...change }])).toEqual([
      { number: "7.1", name: "WDTV", videoCodec: null, hd: false },
    ]);
  });

  test("keeps the characters stations put in names", () => {
    const names = ["KDFW*", "Ion+", "Yes!", "H&I", "Antenna.TV"];
    const lineup = names.map((GuideName, index) => ({
      ...regular,
      GuideNumber: `7.${index + 1}`,
      GuideName,
    }));
    expect(filterLineup(lineup).map((channel) => channel.name)).toEqual(names);
  });

  test("has its name without spaces around it", () => {
    expect(filterLineup([{ ...regular, GuideName: " WDTV " }])).toMatchObject([
      { name: "WDTV" },
    ]);
  });
});

describe("each rule hides a channel on its own", () => {
  test.each<[string, Partial<DeviceLineupEntry>]>([
    ["the DRM field is set", { DRM: 1 }],
    ["the video is HEVC", { VideoCodec: "HEVC" }],
    ["the audio is AC-4", { AudioCodec: "AC4" }],
    ["the modulation is atsc3", { Modulation: "atsc3" }],
    ["the name is Unknown", { GuideName: "Unknown" }],
    ["the name is unknown in another case", { GuideName: "UNKNOWN" }],
    ["the name is empty", { GuideName: "" }],
    ["the name is only spaces", { GuideName: "  " }],
    ["the number is not a channel number", { GuideNumber: "7-1" }],
  ])("hidden when %s", (_rule, change) => {
    expect(filterLineup([{ ...regular, ...change }])).toEqual([]);
  });

  test.each<[string, Partial<DeviceLineupEntry>]>([
    ["the video is H.264", { VideoCodec: "H264" }],
    ["the video is a codec not seen yet", { VideoCodec: "AV1" }],
    ["no codec is named", { VideoCodec: undefined, AudioCodec: undefined }],
    ["the modulation is 8vsb", { Modulation: "8vsb" }],
    ["the name only contains Unknown", { GuideName: "Unknown Worlds" }],
  ])("kept when %s", (_rule, change) => {
    expect(filterLineup([{ ...regular, ...change }])).toHaveLength(1);
  });
});

describe("channels sort by number as people read them", () => {
  test("one, two and four digit numbers", () => {
    const lineup = withNumbers(["5007", "23.4", "11.1", "7.1", "5.1"]);
    expect(numbersOf(filterLineup(lineup))).toEqual([
      "5.1",
      "7.1",
      "11.1",
      "23.4",
      "5007",
    ]);
  });

  test("the part after the dot is a number too", () => {
    const lineup = withNumbers(["55.12", "55.2", "55.1", "8.10", "8.9"]);
    expect(numbersOf(filterLineup(lineup))).toEqual([
      "8.9",
      "8.10",
      "55.1",
      "55.2",
      "55.12",
    ]);
  });

  test("a number with no dot comes before the same number with one", () => {
    const lineup = withNumbers(["7.1", "7", "6.9"]);
    expect(numbersOf(filterLineup(lineup))).toEqual(["6.9", "7", "7.1"]);
  });

  test("numbers that read the same keep one order whatever the device's", () => {
    const lineup = withNumbers(["7.0", "7.1", "7", "7.01"]);
    const sorted = ["7", "7.0", "7.01", "7.1"];
    expect(numbersOf(filterLineup(lineup))).toEqual(sorted);
    expect(numbersOf(filterLineup(lineup.toReversed()))).toEqual(sorted);
  });
});
