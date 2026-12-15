// The guide as the server keeps it: built from what Silicondust's XMLTV
// holds, asked what is on now, next and in a window of time, and told when
// it is due again (C2, D27, D29). Pure: every moment is passed in.
import {
  channelNumberSchema,
  programmeSchema,
  timestampSchema,
  type ChannelNumber,
  type Programme,
  type Timestamp,
} from "@discord-tv/shared";
import { z } from "zod";
import type { Guide, GuideCore } from "./state";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ---------------------------------------------------------------------------
// Building it
// ---------------------------------------------------------------------------

/** One `<channel>` of the XMLTV. */
export interface XmltvChannel {
  /** What programmes point at. Two channels can share one. */
  id: string;
  /** The device's `GuideNumber`, which is what a channel is matched on. */
  lcn: string;
}

/** One `<programme>` of the XMLTV, with its times already read. */
export interface XmltvProgramme extends Programme {
  /** The `id` of the channel, or channels, it is on. */
  channelId: string;
}

/** A guide as it is cached on disk: checked when it is read back. */
export const guideSchema: z.ZodType<Guide> = z.object({
  downloadedAt: timestampSchema,
  programmes: z.record(channelNumberSchema, z.array(programmeSchema)),
});

/**
 * Puts each channel's programmes under its number, in order.
 *
 * Programmes name a channel by `id` and the lineup knows it by number, so
 * the way is number to `<lcn>` to `id` to programmes. One `id` can serve two
 * channels, and both get its programmes (`docs/findings/device.md`). A
 * channel whose `<lcn>` is not a channel number is left out, and so is a
 * programme with no title, one that does not end after it starts, and one
 * that starts before the one ahead of it has ended.
 */
export const buildGuide = (
  downloadedAt: Timestamp,
  channels: readonly XmltvChannel[],
  programmes: readonly XmltvProgramme[],
): Guide => {
  const byId = new Map<string, Programme[]>();
  for (const { channelId, ...fields } of programmes) {
    const programme = programmeSchema.safeParse(fields);
    if (!programme.success) continue;
    const listed = byId.get(channelId);
    if (listed) listed.push(programme.data);
    else byId.set(channelId, [programme.data]);
  }
  for (const [id, listed] of byId) {
    let endsAt = -Infinity;
    byId.set(
      id,
      listed
        .sort((a, b) => a.startsAt - b.startsAt)
        .filter((programme) => {
          if (programme.startsAt < endsAt) return false;
          endsAt = programme.endsAt;
          return true;
        }),
    );
  }

  // A map, so no number can be mistaken for a property of Object.
  const byNumber = new Map<ChannelNumber, readonly Programme[]>();
  for (const { id, lcn } of channels) {
    const listed = byId.get(id);
    if (!listed || byNumber.has(lcn)) continue;
    if (!channelNumberSchema.safeParse(lcn).success) continue;
    byNumber.set(lcn, listed);
  }
  return { downloadedAt, programmes: Object.fromEntries(byNumber) };
};

// ---------------------------------------------------------------------------
// Asking it
// ---------------------------------------------------------------------------

/** Empty for no guide, and for a channel the guide knows nothing about. */
const programmesOf = (
  guide: Guide | null,
  channel: ChannelNumber,
): readonly Programme[] =>
  (guide &&
    Object.hasOwn(guide.programmes, channel) &&
    guide.programmes[channel]) ||
  [];

/**
 * What is on a channel at `now`, and what follows it. When nothing is on,
 * because the guide has a gap there, `next` is still what comes after the
 * gap. Both are null once the channel's data has run out.
 */
export const nowAndNext: GuideCore["nowAndNext"] = (guide, channel, now) => {
  const programmes = programmesOf(guide, channel);
  const index = programmes.findIndex((programme) => programme.endsAt > now);
  const first = programmes[index];
  if (!first) return { now: null, next: null };
  if (first.startsAt > now) return { now: null, next: first };
  return { now: first, next: programmes[index + 1] ?? null };
};

export const guideWindow: GuideCore["guideWindow"] = (
  guide,
  channels,
  from,
  to,
) =>
  channels.map((number) => ({
    number,
    programmes: programmesOf(guide, number).filter(
      (programme) => programme.startsAt < to && programme.endsAt > from,
    ),
  }));

/** The end of the last programme on any channel. */
export const guideEndsAt: GuideCore["guideEndsAt"] = (guide) => {
  let endsAt: Timestamp | null = null;
  for (const programmes of Object.values(guide?.programmes ?? {})) {
    const last = programmes.at(-1);
    if (last && (endsAt === null || last.endsAt > endsAt)) endsAt = last.endsAt;
  }
  return endsAt;
};

// ---------------------------------------------------------------------------
// When it is downloaded
// ---------------------------------------------------------------------------

/** Silicondust asks for one download a day, at a random time (D27). */
const GUIDE_REFRESH_MIN_MS = 20 * HOUR;
const GUIDE_REFRESH_MAX_MS = 28 * HOUR;

/**
 * When the guide is due: 20 to 28 hours after it was downloaded, or at once
 * when there is none, or when the clock reads earlier than the download.
 * Until then the guide is fresh and is not downloaded again.
 *
 * @param random From 0 up to 1, as `Math.random()` gives. It picks the
 *   moment between the 20 and the 28 hours.
 */
export const guideDueAt = (
  guide: Guide | null,
  now: Timestamp,
  random: number,
): Timestamp => {
  if (!guide || guide.downloadedAt > now) return now;
  const wait =
    GUIDE_REFRESH_MIN_MS +
    Math.floor(random * (GUIDE_REFRESH_MAX_MS - GUIDE_REFRESH_MIN_MS));
  return guide.downloadedAt + wait;
};

const FIRST_RETRY_MS = 5 * MINUTE;
const LONGEST_RETRY_MS = 4 * HOUR;

/**
 * How long to wait after a download that failed: 5 minutes after the first,
 * twice as long after each one more, and never over 4 hours.
 *
 * @param failures How many downloads in a row have failed, this one included.
 */
export const guideRetryDelayMs = (failures: number): number =>
  Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, failures - 1), LONGEST_RETRY_MS);
