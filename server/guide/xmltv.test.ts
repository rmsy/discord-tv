import { programmeSchema } from "@discord-tv/shared";
import { describe, expect, test } from "vitest";
import { guideEndsAt, guideWindow, nowAndNext } from "../core";
import { fixture } from "../testing/fixtures";
import { parseXmltv, xmltvTime } from "./xmltv";

const DOWNLOADED = Date.UTC(2026, 11, 8, 5, 44);

/** A guide of one or more channels, written as Silicondust writes it. */
const xmltv = (body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\n<tv source-info-name="HDHomeRun">${body}</tv>`;

const channel = (id: string, ...numbers: string[]): string =>
  `<channel id="${id}"><display-name>${id}</display-name>${numbers
    .map((number) => `<lcn>${number}</lcn>`)
    .join("")}</channel>`;

const programme = (
  id: string,
  start: string,
  stop: string,
  inner = "<title>Show</title>",
): string =>
  `<programme start="${start}" stop="${stop}" channel="${id}">${inner}</programme>`;

describe("the captured guide", () => {
  const xml = fixture("guide.xml");
  const guide = parseXmltv(xml, DOWNLOADED);

  // Each <channel>'s id and number, read straight from the file.
  const listed = [
    ...xml.matchAll(/<channel id="([^"]+)">[\s\S]*?<lcn>([^<]+)<\/lcn>/g),
  ].map(([, id, number]) => ({ id: id ?? "", number: number ?? "" }));

  test("every channel is filed under its <lcn>", () => {
    expect(listed.length).toBeGreaterThan(0);
    expect(Object.keys(guide.programmes).sort()).toEqual(
      listed.map(({ number }) => number).sort(),
    );
  });

  // Every number each id is listed under.
  const numbersById = new Map<string, string[]>();
  for (const { id, number } of listed) {
    numbersById.set(id, [...(numbersById.get(id) ?? []), number]);
  }

  test("every programme is in the file", () => {
    const filed = [...numbersById.values()].reduce(
      (sum, [number]) => sum + (guide.programmes[number ?? ""]?.length ?? 0),
      0,
    );
    expect(filed).toBe(xml.match(/<programme /g)?.length);
  });

  test("two numbers that share an id both get its programmes", () => {
    const shared = [...numbersById.values()].filter((n) => n.length > 1);
    // The file has two such pairs (docs/findings/device.md).
    expect(shared.length).toBeGreaterThanOrEqual(2);
    for (const [first = "", ...others] of shared) {
      for (const other of others) {
        expect(guide.programmes[other]).toEqual(guide.programmes[first]);
      }
    }
  });

  test("programmes are valid, in order and never overlap", () => {
    for (const programmes of Object.values(guide.programmes)) {
      programmes.forEach((current, index) => {
        expect(programmeSchema.parse(current)).toEqual(current);
        const after = programmes[index + 1];
        if (after)
          expect(after.startsAt).toBeGreaterThanOrEqual(current.endsAt);
      });
    }
  });

  test("times are read as UTC", () => {
    const starts = Object.values(guide.programmes).flatMap((programmes) =>
      programmes.map((p) => p.startsAt),
    );
    // The file's first start is 05:00 UTC on the day it was downloaded.
    expect(Math.min(...starts)).toBe(Date.UTC(2026, 11, 8, 5, 0));
  });

  test("a sub-title becomes the subtitle, and its absence null", () => {
    const all = Object.values(guide.programmes).flat();
    const withSubtitle = all.filter((p) => p.subtitle !== null);
    expect(withSubtitle.length).toBeGreaterThan(0);
    expect(withSubtitle.length).toBeLessThan(all.length);
  });

  test("each channel's logo is read, and numbers that share an id share it", () => {
    expect(guide.icons).toEqual({
      "104.1": "https://img.hdhomerun.com/channels/US19616.png",
      "4.1": "https://img.hdhomerun.com/channels/US19616.png",
      "11.2": "https://img.hdhomerun.com/channels/US91694.png",
      "2.1": "https://img.hdhomerun.com/channels/US20371.png",
      "27.5": "https://img.hdhomerun.com/channels/US82682.png",
      "29.6": "https://img.hdhomerun.com/channels/US82682.png",
    });
  });

  test("it keeps when it was downloaded", () => {
    expect(guide.downloadedAt).toBe(DOWNLOADED);
  });

  const numbers = Object.keys(guide.programmes);

  test("every channel has something on as it was downloaded, and next", () => {
    for (const number of numbers) {
      const { now, next } = nowAndNext(guide, number, DOWNLOADED);
      expect(now?.startsAt).toBeLessThanOrEqual(DOWNLOADED);
      expect(now?.endsAt).toBeGreaterThan(DOWNLOADED);
      if (next) expect(next.startsAt).toBeGreaterThanOrEqual(now?.endsAt ?? 0);
    }
  });

  test("a window of the whole guide holds every programme", () => {
    const rows = guideWindow(guide, numbers, 0, guideEndsAt(guide) ?? 0);
    expect(rows.map((row) => row.programmes)).toEqual(
      numbers.map((number) => guide.programmes[number]),
    );
  });

  test("a window an hour long holds only what is on in that hour", () => {
    const from = Date.UTC(2026, 11, 8, 6);
    const to = Date.UTC(2026, 11, 8, 7);
    for (const { programmes } of guideWindow(guide, numbers, from, to)) {
      expect(programmes.length).toBeGreaterThan(0);
      for (const p of programmes) {
        expect(p.startsAt).toBeLessThan(to);
        expect(p.endsAt).toBeGreaterThan(from);
      }
    }
  });
});

describe("reading logos", () => {
  const icon = (src: string) => `<icon src="${src}" width="360" height="270"/>`;
  const withIcon = (id: string, number: string, ...icons: string[]) =>
    `<channel id="${id}"><lcn>${number}</lcn>${icons.map(icon).join("")}</channel>`;
  const LOGO = "https://img.hdhomerun.com/channels/US1.png";

  test("a channel with no icon has none, and one with no programmes still has its own", () => {
    const guide = parseXmltv(
      xmltv(
        withIcon("a", "7.1", LOGO) +
          channel("b", "8.1") +
          withIcon("c", "9.1", " https://example.com/channels/US1.png ") +
          withIcon("d", "10.1", "") +
          programme("b", "20261208050000", "20261208060000"),
      ),
      DOWNLOADED,
    );
    // Which addresses are fetched is not the reader's to say: see logos.ts.
    expect(guide.icons).toEqual({
      "7.1": LOGO,
      "9.1": "https://example.com/channels/US1.png",
    });
    expect(Object.keys(guide.programmes)).toEqual(["8.1"]);
  });

  test("of several icons, the first is used", () => {
    const guide = parseXmltv(
      xmltv(withIcon("a", "7.1", "", LOGO, "https://example.com/x.png")),
      DOWNLOADED,
    );
    expect(guide.icons).toEqual({ "7.1": LOGO });
  });
});

describe("reading the guide", () => {
  test("entities in a title are decoded and space is trimmed", () => {
    const guide = parseXmltv(
      xmltv(
        channel("a", "7.1") +
          programme(
            "a",
            "20261208050000 +0000",
            "20261208060000 +0000",
            '<title lang="en">  Caf&#233; &amp; &quot;Friends&quot; </title><sub-title lang="en">Part &#x31;</sub-title>',
          ),
      ),
      DOWNLOADED,
    );
    expect(guide.programmes["7.1"]).toEqual([
      {
        title: 'Café & "Friends"',
        subtitle: "Part 1",
        startsAt: Date.UTC(2026, 11, 8, 5),
        endsAt: Date.UTC(2026, 11, 8, 6),
      },
    ]);
  });

  test("the first title with text is used", () => {
    const guide = parseXmltv(
      xmltv(
        channel("a", "7.1") +
          programme(
            "a",
            "20261208050000",
            "20261208060000",
            '<title lang="es"> </title><title lang="en">News</title><sub-title></sub-title>',
          ),
      ),
      DOWNLOADED,
    );
    expect(guide.programmes["7.1"]?.[0]).toMatchObject({
      title: "News",
      subtitle: null,
    });
  });

  test("a programme with no title or a time it cannot read is left out", () => {
    const guide = parseXmltv(
      xmltv(
        channel("a", "7.1") +
          programme("a", "20261208050000", "20261208060000", "") +
          programme("a", "20261208060000 BST", "20261208070000") +
          programme("a", "20261208070000", "nonsense") +
          programme("a", "20261208090000", "20261208080000") +
          programme("a", "20261208100000", "20261208110000"),
      ),
      DOWNLOADED,
    );
    expect(guide.programmes["7.1"]).toEqual([
      {
        title: "Show",
        subtitle: null,
        startsAt: Date.UTC(2026, 11, 8, 10),
        endsAt: Date.UTC(2026, 11, 8, 11),
      },
    ]);
  });

  test("programmes are put in order, and an overlap is cut short", () => {
    // Listed out of order. B starts before A ends. D lies inside C, and
    // the news inside the movie. F starts with E and runs past it.
    const listed: [string, string, string][] = [
      ["C", "0700", "0800"],
      ["A", "0500", "0630"],
      ["B", "0600", "0700"],
      ["D", "0700", "0730"],
      ["Movie", "0800", "1200"],
      ["News", "0900", "0930"],
      ["E", "1200", "1230"],
      ["F", "1200", "1300"],
    ];
    const guide = parseXmltv(
      xmltv(
        channel("a", "7.1") +
          listed
            .map(([title, from, to]) =>
              programme(
                "a",
                `20261208${from}00`,
                `20261208${to}00`,
                `<title>${title}</title>`,
              ),
            )
            .join(""),
      ),
      DOWNLOADED,
    );
    const hour = (h: number, m = 0): number => Date.UTC(2026, 11, 8, h, m);
    expect(
      guide.programmes["7.1"]?.map(({ title, startsAt, endsAt }) => ({
        title,
        startsAt,
        endsAt,
      })),
    ).toEqual([
      { title: "A", startsAt: hour(5), endsAt: hour(6) },
      { title: "B", startsAt: hour(6), endsAt: hour(7) },
      { title: "C", startsAt: hour(7), endsAt: hour(8) },
      { title: "Movie", startsAt: hour(8), endsAt: hour(12) },
      { title: "F", startsAt: hour(12), endsAt: hour(13) },
    ]);
  });

  test("a channel with no programmes, or no channel number, is not filed", () => {
    const guide = parseXmltv(
      xmltv(
        channel("a", "7.1") +
          channel("b", "9.1") +
          channel("c", "not a number") +
          channel("d") +
          programme("a", "20261208050000", "20261208060000") +
          programme("c", "20261208050000", "20261208060000") +
          programme("d", "20261208050000", "20261208060000") +
          programme("unlisted", "20261208050000", "20261208060000"),
      ),
      DOWNLOADED,
    );
    expect(Object.keys(guide.programmes)).toEqual(["7.1"]);
  });

  test("an empty guide has no channels", () => {
    expect(parseXmltv(xmltv(""), DOWNLOADED).programmes).toEqual({});
    expect(parseXmltv("<tv/>", DOWNLOADED).programmes).toEqual({});
  });

  test("text that is not an XMLTV guide is refused", () => {
    expect(() => parseXmltv("", DOWNLOADED)).toThrow();
    expect(() =>
      parseXmltv("<html><body>Oops</body></html>", DOWNLOADED),
    ).toThrow();
    // Cut off in the middle, as a broken download would be.
    const whole = fixture("guide.xml");
    expect(() =>
      parseXmltv(whole.slice(0, whole.length / 2), DOWNLOADED),
    ).toThrow();
  });
});

describe("xmltvTime", () => {
  test.each([
    ["20261208053000 +0000", Date.UTC(2026, 11, 8, 5, 30)],
    ["20261208053000", Date.UTC(2026, 11, 8, 5, 30)],
    ["202612080530", Date.UTC(2026, 11, 8, 5, 30)],
    ["20261208053000 -0600", Date.UTC(2026, 11, 8, 11, 30)],
    ["20261208053000 +0530", Date.UTC(2026, 11, 8, 0, 0)],
    ["20261208053000+0100", Date.UTC(2026, 11, 8, 4, 30)],
  ])("%s", (value, expected) => {
    expect(xmltvTime(value)).toBe(expected);
  });

  test.each([
    undefined,
    "",
    "2026",
    "20261208053000 BST",
    "yesterday",
    "20261232010000 +0000",
    "20261308010000",
    "20261208240000",
    "20261208056000",
  ])("%s cannot be read", (value) => {
    expect(xmltvTime(value)).toBeNull();
  });
});
