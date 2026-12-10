// Silicondust's XMLTV guide, read into the server's `Guide`. How the real
// file looks is in docs/findings/device.md, "One guide download".
import {
  channelNumberSchema,
  type ChannelNumber,
  type Programme,
  type Timestamp,
} from "@discord-tv/shared";
import { XMLParser } from "fast-xml-parser";
import type { Guide } from "../core";

/** The elements that can appear more than once where they are read. */
const REPEATED = new Set([
  "channel",
  "programme",
  "lcn",
  "icon",
  "title",
  "sub-title",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name, _path, _leaf, isAttribute) =>
    !isAttribute && REPEATED.has(name),
  // Every value stays text: "2.10" is not the number 2.1.
  parseTagValue: false,
  parseAttributeValue: false,
  // `&#233;` and `&eacute;` as well as XML's own five.
  htmlEntities: true,
});

/** A text element, or one with attributes such as `<title lang="en">`. */
type Text = string | { "#text"?: string };

interface XmltvChannel {
  id?: string;
  lcn?: Text[];
  icon?: { src?: string }[];
}

interface XmltvProgramme {
  channel?: string;
  start?: string;
  stop?: string;
  title?: Text[];
  "sub-title"?: Text[];
}

interface Xmltv {
  tv?: { channel?: XmltvChannel[]; programme?: XmltvProgramme[] } | "";
}

/** The first of the element's values that has any text, or null. */
const firstText = (values: readonly Text[] | undefined): string | null => {
  for (const value of values ?? []) {
    const text = (typeof value === "string" ? value : value["#text"])?.trim();
    if (text) return text;
  }
  return null;
};

const XMLTV_TIME =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-])(\d{2})(\d{2}))?$/;

/**
 * "20261208053000 +0000" as a moment, or null if it cannot be read. Seconds
 * may be left out, and so may the offset, which then means UTC, as the
 * XMLTV DTD says. A zone written as a name ("BST") is not read, and nor is
 * a moment that does not exist, such as December 32.
 */
export function xmltvTime(value: string | undefined): Timestamp | null {
  const parts = XMLTV_TIME.exec(value?.trim() ?? "");
  if (!parts) return null;
  const [, year, month, day, hour, minute, second = "0", sign, oh, om] = parts;
  const fields = [year, month, day, hour, minute, second].map(Number);
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, se = 0] = fields;
  const utc = Date.UTC(y, mo - 1, d, h, mi, se);
  // Date.UTC carries a day 32 or an hour 24 into the next: refuse those.
  const read = new Date(utc);
  const back = [
    read.getUTCFullYear(),
    read.getUTCMonth() + 1,
    read.getUTCDate(),
    read.getUTCHours(),
    read.getUTCMinutes(),
    read.getUTCSeconds(),
  ];
  if (back.some((value, index) => value !== fields[index])) return null;
  const offset = sign
    ? (sign === "-" ? -1 : 1) * (Number(oh) * 60 + Number(om)) * 60_000
    : 0;
  const time = utc - offset;
  return Number.isSafeInteger(time) && time >= 0 ? time : null;
}

/**
 * In order of their start, with no two overlapping. One that lies wholly
 * inside the one before it is dropped, so that a long programme does not
 * lose its end. One that starts inside the one before it and runs past its
 * end cuts that one short, and one cut to nothing is dropped.
 */
function inOrder(programmes: Programme[]): Programme[] {
  const sorted = programmes.toSorted((a, b) => a.startsAt - b.startsAt);
  const kept: Programme[] = [];
  for (const programme of sorted) {
    const before = kept.at(-1);
    if (before && before.endsAt > programme.startsAt) {
      if (programme.endsAt <= before.endsAt) continue;
      if (before.startsAt === programme.startsAt) kept.pop();
      else kept[kept.length - 1] = { ...before, endsAt: programme.startsAt };
    }
    kept.push(programme);
  }
  return kept;
}

/** The guide, with the address of each channel's logo. */
export interface ParsedGuide extends Guide {
  /**
   * The address of each channel's `<icon>`, by channel number, as the guide
   * gives it. Two numbers that share an id share it. Which addresses are
   * fetched is `./logos`'s business.
   */
  icons: Record<ChannelNumber, string>;
}

/**
 * Reads the guide and files each channel's programmes and logo under its
 * number.
 *
 * Channels are matched by `<lcn>`, which is the lineup's `GuideNumber`, and
 * never by name. One `id` can serve two numbers (4.1 and 104.1), so both
 * get its programmes. A programme without a title or a time that can be
 * read is left out. A channel listed with no programmes is not filed, and so
 * is the same as one the guide does not list: it shows without titles. Its
 * logo is still filed. Which logos are fetched is `./logos`'s business.
 *
 * @throws {Error} when the text is not XML, or not an XMLTV guide.
 */
export function parseXmltv(xml: string, downloadedAt: Timestamp): ParsedGuide {
  const parsed = parser.parse(xml, true) as Xmltv;
  if (parsed.tv === undefined) throw new Error("not an XMLTV guide");
  const { channel: channels = [], programme: listed = [] } = parsed.tv || {};

  const byId = new Map<string, Programme[]>();
  for (const { channel: id, start, stop, title, "sub-title": sub } of listed) {
    const startsAt = xmltvTime(start);
    const endsAt = xmltvTime(stop);
    const name = firstText(title);
    if (!id || startsAt === null || endsAt === null || !name) continue;
    if (endsAt <= startsAt) continue;
    const programme = {
      title: name,
      subtitle: firstText(sub),
      startsAt,
      endsAt,
    };
    const known = byId.get(id);
    if (known) known.push(programme);
    else byId.set(id, [programme]);
  }

  // Two numbers that share an id share one ordered list.
  for (const [id, found] of byId) byId.set(id, inOrder(found));

  const programmes: Record<ChannelNumber, readonly Programme[]> = {};
  const icons: Record<ChannelNumber, string> = {};
  for (const { id, lcn, icon } of channels) {
    const own = id === undefined ? undefined : byId.get(id);
    const logo = icon?.map(({ src }) => src?.trim()).find(Boolean);
    for (const value of lcn ?? []) {
      const number = channelNumberSchema.safeParse(firstText([value])).data;
      if (number === undefined) continue;
      if (own) programmes[number] = own;
      if (logo !== undefined) icons[number] = logo;
    }
  }
  return { downloadedAt, programmes, icons };
}
