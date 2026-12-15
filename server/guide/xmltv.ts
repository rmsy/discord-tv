// Reads Silicondust's XMLTV into the server's guide. What the file looks like
// is in docs/findings/device.md, under "One guide download".
import type { Timestamp } from "@discord-tv/shared";
import { XMLParser } from "fast-xml-parser";
import {
  buildGuide,
  type Guide,
  type XmltvChannel,
  type XmltvProgramme,
} from "../core";

const ATTRIBUTE = "@";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: ATTRIBUTE,
  // Everything stays text. Read as numbers, the channel "2.10" would become
  // 2.1 and the show "24" a number.
  parseTagValue: false,
  // Also reads references by number, such as &#233;, which the parser
  // otherwise leaves as they are.
  htmlEntities: true,
});

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A tag that appears once is a value, and one that repeats is a list. */
const each = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const nodes = (value: unknown): Node[] => each(value).filter(isNode);

/**
 * The text of the first of these tags that has any. A tag with attributes,
 * such as `<title lang="en">`, holds its text under `#text`.
 */
const text = (value: unknown): string | null => {
  for (const tag of each(value)) {
    const words = isNode(tag) ? tag["#text"] : tag;
    const trimmed = typeof words === "string" ? words.trim() : "";
    if (trimmed !== "") return trimmed;
  }
  return null;
};

const XMLTV_TIME =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?$/;

/**
 * A time as XMLTV writes it, "20261208053000 +0000". Silicondust's are all
 * UTC. Another offset is honoured and none means UTC, as XMLTV says. Null for
 * anything else.
 */
export function xmltvTime(value: unknown): Timestamp | null {
  if (typeof value !== "string") return null;
  const match = XMLTV_TIME.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second, sign, hours, minutes] =
    match;
  const onItsOwnClock = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  const offsetMs = (Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * 60_000;
  return sign === "-" ? onItsOwnClock + offsetMs : onItsOwnClock - offsetMs;
}

/**
 * @param downloadedAt When the file was downloaded, which the guide carries.
 * @throws When the text holds no programme on any channel: not XMLTV, or a
 *   guide that is empty. The parser itself reads anything without complaint.
 */
export function parseXmltv(xml: string, downloadedAt: Timestamp): Guide {
  const document: unknown = parser.parse(xml);
  const tv = isNode(document) && isNode(document.tv) ? document.tv : {};

  const channels = nodes(tv.channel).flatMap((channel): XmltvChannel[] => {
    const id = channel[`${ATTRIBUTE}id`];
    const lcn = text(channel.lcn);
    return typeof id === "string" && lcn !== null ? [{ id, lcn }] : [];
  });

  const programmes = nodes(tv.programme).flatMap(
    (programme): XmltvProgramme[] => {
      const channelId = programme[`${ATTRIBUTE}channel`];
      const title = text(programme.title);
      const startsAt = xmltvTime(programme[`${ATTRIBUTE}start`]);
      const endsAt = xmltvTime(programme[`${ATTRIBUTE}stop`]);
      if (
        typeof channelId !== "string" ||
        title === null ||
        startsAt === null ||
        endsAt === null
      ) {
        return [];
      }
      const subtitle = text(programme["sub-title"]);
      return [{ channelId, title, subtitle, startsAt, endsAt }];
    },
  );

  const guide = buildGuide(downloadedAt, channels, programmes);
  if (Object.keys(guide.programmes).length === 0) {
    throw new Error("The guide that was downloaded has no programmes");
  }
  return guide;
}
