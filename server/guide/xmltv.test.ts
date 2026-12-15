import type { Timestamp } from "@discord-tv/shared";
import { HOUR } from "@discord-tv/shared/fixtures";
import { describe, expect, test } from "vitest";
import { guideEndsAt, guideSchema, guideWindow, nowAndNext } from "../core";
import { fixture } from "../testing/fixtures";
import { parseXmltv, xmltvTime } from "./xmltv";

/** A time on December 8, 2026, UTC, which is the clock the fixture is on. */
const at = (time: string): Timestamp => Date.parse(`2026-12-08T${time}:00Z`);

/** When ticket 1 downloaded the fixture. */
const DOWNLOADED = at("05:44");

const tv = (inside: string): string =>
  `<?xml version="1.0" encoding="utf-8"?><tv source-info-name="HDHomeRun">${inside}</tv>`;
const channel = (id: string, lcn: string): string =>
  `<channel id="${id}"><display-name>${lcn}</display-name><lcn>${lcn}</lcn><icon src="https://img.test/${id}.png"/></channel>`;
const programme = (
  id: string,
  inside: string,
  start = "20261208053000 +0000",
  stop = "20261208060000 +0000",
): string =>
  `<programme start="${start}" stop="${stop}" channel="${id}">${inside}</programme>`;

/** The one channel's programmes, from a file with channel 7.1 under id "a". */
const parsed = (programmes: string) =>
  parseXmltv(tv(channel("a", "7.1") + programmes), DOWNLOADED).programmes[
    "7.1"
  ];

// What ticket 1 captured: six channels and four hours of the real guide.
describe("the captured guide", () => {
  const guide = parseXmltv(fixture("guide.xml"), DOWNLOADED);
  const titles = (number: string): string[] =>
    (guide.programmes[number] ?? []).map((programme) => programme.title);

  test("has its six channels under their guide numbers", () => {
    expect(Object.keys(guide.programmes).sort()).toEqual([
      "104.1",
      "11.2",
      "2.1",
      "27.5",
      "29.6",
      "4.1",
    ]);
    expect(guide.downloadedAt).toBe(DOWNLOADED);
  });

  test("is a guide the cache can hold", () => {
    expect(guideSchema.parse(JSON.parse(JSON.stringify(guide)))).toEqual(guide);
  });

  test("has every programme of a channel, in order", () => {
    expect(guide.programmes["4.1"]).toHaveLength(8);
    expect(guide.programmes["2.1"]).toHaveLength(8);
    expect(guide.programmes["11.2"]).toHaveLength(7);
    expect(titles("4.1").slice(0, 4)).toEqual([
      "Extra",
      "TMZ",
      "Fox 4 News at 10",
      "Chicago P.D.",
    ]);
    expect(guide.programmes["4.1"]?.[0]).toEqual({
      title: "Extra",
      subtitle: null,
      startsAt: at("05:30"),
      endsAt: at("06:00"),
    });
  });

  test("reads the episode's name where there is one", () => {
    expect(guide.programmes["4.1"]?.[3]).toEqual({
      title: "Chicago P.D.",
      subtitle: "Fractures",
      startsAt: at("07:00"),
      endsAt: at("08:00"),
    });
  });

  // 84 ids serve 89 channels on the real device. A parser that keys
  // channels by id loses one of each pair.
  test("gives two channels that share an id the same programmes", () => {
    expect(guide.programmes["104.1"]).toEqual(guide.programmes["4.1"]);
    expect(guide.programmes["29.6"]).toEqual(guide.programmes["27.5"]);
    expect(titles("29.6")).toEqual(["Shopping"]);
  });

  test("answers what is on now and next", () => {
    expect(nowAndNext(guide, "4.1", DOWNLOADED)).toMatchObject({
      now: { title: "Extra", endsAt: at("06:00") },
      next: { title: "TMZ", startsAt: at("06:00") },
    });
    expect(nowAndNext(guide, "27.5", DOWNLOADED)).toMatchObject({
      now: { title: "Shopping", startsAt: at("05:00"), endsAt: at("13:00") },
      next: null,
    });
    // The device's lineup has it, and the guide does not.
    expect(nowAndNext(guide, "55.12", DOWNLOADED)).toEqual({
      now: null,
      next: null,
    });
  });

  test("answers every programme in a window, per channel", () => {
    const rows = guideWindow(
      guide,
      ["2.1", "55.12", "29.6"],
      at("06:30"),
      at("07:30"),
    );

    expect(rows.map((row) => row.number)).toEqual(["2.1", "55.12", "29.6"]);
    expect(rows[0]?.programmes).toEqual([
      expect.objectContaining({ startsAt: at("06:00"), endsAt: at("07:00") }),
      expect.objectContaining({ startsAt: at("07:00"), endsAt: at("07:30") }),
    ]);
    expect(rows[1]?.programmes).toEqual([]);
    expect(rows[2]?.programmes).toHaveLength(1);
  });

  test("ends where its last programme does", () => {
    expect(guideEndsAt(guide)).toBe(at("13:00"));
  });
});

describe("parseXmltv", () => {
  test("reads a file with one channel and one programme", () => {
    expect(parsed(programme("a", "<title>Extra</title>"))).toEqual([
      {
        title: "Extra",
        subtitle: null,
        startsAt: at("05:30"),
        endsAt: at("06:00"),
      },
    ]);
  });

  test("keeps a title and a channel number as they are written", () => {
    const guide = parseXmltv(
      tv(
        channel("a", "2.10") +
          channel("b", "5007") +
          programme("a", "<title>24</title><sub-title>007</sub-title>") +
          programme("b", "<title> 1923 </title>"),
      ),
      DOWNLOADED,
    );

    expect(Object.keys(guide.programmes).sort()).toEqual(["2.10", "5007"]);
    expect(guide.programmes["2.10"]?.[0]).toMatchObject({
      title: "24",
      subtitle: "007",
    });
    expect(guide.programmes["5007"]?.[0]?.title).toBe("1923");
  });

  test("reads what XML writes with an ampersand", () => {
    const [first] =
      parsed(
        programme(
          "a",
          "<title>Tom &amp; Jerry&apos;s &quot;Pok&#233;mon&#x2122;&quot; &lt;3</title>" +
            "<sub-title>R&amp;B</sub-title>",
        ),
      ) ?? [];

    expect(first?.title).toBe(`Tom & Jerry's "Pokémon™" <3`);
    expect(first?.subtitle).toBe("R&B");
  });

  test("reads a title that says its language, and the first of several", () => {
    const [first] =
      parsed(
        programme(
          "a",
          '<title lang="es">El Tiempo</title><title lang="en">The Weather</title>' +
            '<sub-title lang="es"></sub-title><sub-title lang="en">Tonight</sub-title>' +
            '<desc lang="en">Skies.</desc><category>News</category><new/>',
        ),
      ) ?? [];

    expect(first).toMatchObject({ title: "El Tiempo", subtitle: "Tonight" });
  });

  test("leaves out a programme without a title, a time or a channel", () => {
    const good = programme("a", "<title>Kept</title>");
    const guide = parsed(
      programme("a", "<title></title>", "20261208040000 +0000") +
        programme("a", "<desc>No title</desc>", "20261208040000 +0000") +
        programme("a", "<title>No end</title>", "20261208040000 +0000", "") +
        programme("a", "<title>Bad start</title>", "yesterday") +
        '<programme start="20261208040000 +0000" stop="20261208050000 +0000"><title>Nowhere</title></programme>' +
        good,
    );

    expect(guide?.map((programme) => programme.title)).toEqual(["Kept"]);
  });

  test("leaves out a channel that has no number", () => {
    const guide = parseXmltv(
      tv(
        '<channel id="b"><display-name>8.1 WFAA</display-name></channel>' +
          "<channel><lcn>9.1</lcn></channel>" +
          channel("a", "7.1") +
          programme("a", "<title>Kept</title>") +
          programme("b", "<title>Lost</title>"),
      ),
      DOWNLOADED,
    );

    expect(Object.keys(guide.programmes)).toEqual(["7.1"]);
  });

  test.each([
    ["nothing", ""],
    ["something that is not XML", "Bad Gateway"],
    ["a page", "<html><body><h1>503</h1></body></html>"],
    ["a guide with no channels", tv("")],
    ["a guide with channels and no programmes", tv(channel("a", "7.1"))],
    [
      "a guide cut off in its first programme",
      tv(channel("a", "7.1")).replace("</tv>", '<programme start="2026'),
    ],
    ["a list where the guide should be", "<tv>a</tv><tv>b</tv>"],
  ])("refuses %s", (_, xml) => {
    expect(() => parseXmltv(xml, DOWNLOADED)).toThrow();
  });

  // The real guide is 4 MB, with 89 channels and 5,071 programmes. The
  // parser has limits on what it unpacks, and they must not be met by a
  // guide of that size.
  test("reads a guide the size of the real one", () => {
    const channels = Array.from({ length: 89 }, (_, index) => index);
    const start = at("05:00");
    const stamp = (time: Timestamp): string =>
      `${new Date(time).toISOString().replace(/\D/g, "").slice(0, 14)} +0000`;
    const xml = tv(
      channels
        .map((index) => channel(`id${index}`, `${index + 2}.1`))
        .join("") +
        channels
          .flatMap((index) =>
            Array.from({ length: 57 }, (_, slot) =>
              programme(
                `id${index}`,
                `<title>Show ${slot} &amp; &quot;Friends&quot;</title>` +
                  `<desc lang="en">${"It&apos;s on &amp; it&apos;s good. ".repeat(20)}</desc>` +
                  "<category>Series</category><language>en</language>",
                stamp(start + slot * HOUR),
                stamp(start + (slot + 1) * HOUR),
              ),
            ),
          )
          .join(""),
    );
    expect(xml.length).toBeGreaterThan(4_000_000);

    const guide = parseXmltv(xml, DOWNLOADED);

    expect(Object.keys(guide.programmes)).toHaveLength(89);
    expect(guide.programmes["90.1"]).toHaveLength(57);
    expect(guide.programmes["90.1"]?.[56]).toEqual({
      title: 'Show 56 & "Friends"',
      subtitle: null,
      startsAt: start + 56 * HOUR,
      endsAt: start + 57 * HOUR,
    });
    expect(guideEndsAt(guide)).toBe(start + 57 * HOUR);
  });
});

describe("xmltvTime", () => {
  test("reads the UTC times Silicondust writes", () => {
    expect(xmltvTime("20261208053000 +0000")).toBe(at("05:30"));
  });

  test("honours another offset", () => {
    expect(xmltvTime("20261207233000 -0600")).toBe(at("05:30"));
    expect(xmltvTime("20261208110000 +0530")).toBe(at("05:30"));
    expect(xmltvTime("20261208050000 -0030")).toBe(at("05:30"));
    expect(xmltvTime("20261208053000+0000")).toBe(at("05:30"));
  });

  test("takes a time with no offset as UTC", () => {
    expect(xmltvTime("20261208053000")).toBe(at("05:30"));
  });

  test.each([
    "",
    "yesterday",
    "2026-12-08T05:30:00Z",
    "202612080530",
    "20261208053000 CST",
    "20261208053000 +00",
    undefined,
    20261208053000,
  ])("is null for %j", (value) => {
    expect(xmltvTime(value)).toBeNull();
  });
});
