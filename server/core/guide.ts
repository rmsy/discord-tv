// What is on, from the parsed guide (C2, D29), and when to download it next
// (D27). Every answer is worked out from what the caller gives, the moment
// and the random number included: nothing here reads a clock.
import type { ChannelNumber, Programme, Timestamp } from "@discord-tv/shared";
import type { Guide, GuideCore } from "./state";

/**
 * The channel's programmes, in order. Empty with no guide, and for a channel
 * the guide knows nothing about: the number is looked up as the guide's own
 * key only, so "constructor" finds nothing.
 */
const programmesOf = (
  guide: Guide | null,
  channel: ChannelNumber,
): readonly Programme[] =>
  guide && Object.hasOwn(guide.programmes, channel)
    ? (guide.programmes[channel] ?? [])
    : [];

/**
 * What is on at `now`, and the programme after it. Between two programmes
 * nothing is on and `next` is the one coming up. Both are null for a
 * channel without guide data, and `next` is null past the guide's end.
 */
export const nowAndNext: GuideCore["nowAndNext"] = (guide, channel, now) => {
  const programmes = programmesOf(guide, channel);
  // The first that has not ended. They are in order and never overlap.
  const index = programmes.findIndex((programme) => programme.endsAt > now);
  const first = programmes[index];
  if (!first) return { now: null, next: null };
  if (first.startsAt > now) return { now: null, next: first };
  return { now: first, next: programmes[index + 1] ?? null };
};

/**
 * Each channel asked for, in that order, with every programme on at some
 * point between `from` and `to`. One that starts before `from` or ends after
 * `to` is included whole.
 */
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

/** The latest end of any channel's last programme. Null with no programmes. */
export const guideEndsAt: GuideCore["guideEndsAt"] = (guide) => {
  if (!guide) return null;
  let end: number | null = null;
  for (const programmes of Object.values(guide.programmes)) {
    const last = programmes.at(-1);
    if (last && (end === null || last.endsAt > end)) end = last.endsAt;
  }
  return end;
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * How long after a download the next one is due: a random time in this
 * range each time, as Silicondust asks (D27).
 */
export const DOWNLOAD_EVERY_MS = { min: 20 * HOUR_MS, max: 28 * HOUR_MS };

/**
 * How long after a failed download the next try is: the first wait, which
 * doubles after each failure in a row up to the longest.
 */
export const RETRY_AFTER_MS = { first: 10 * 60 * 1000, longest: 4 * HOUR_MS };

/**
 * When the download after one made at `downloadedAt` is due.
 *
 * @param random From 0 up to 1, as `Math.random()` gives.
 */
export const nextDownloadAt = (
  downloadedAt: Timestamp,
  random: number,
): Timestamp => {
  const { min, max } = DOWNLOAD_EVERY_MS;
  return downloadedAt + Math.round(min + random * (max - min));
};

/** The wait before the next try, after `failures` failed downloads in a row. */
export const retryAfterMs = (failures: number): number =>
  Math.min(
    RETRY_AFTER_MS.first * 2 ** Math.max(0, failures - 1),
    RETRY_AFTER_MS.longest,
  );

/**
 * When to download, at the start, given when the cache said the next one
 * was due. One already due is due now. A clock that has gone back since
 * makes it wait no longer than a download would.
 */
export const downloadDueAt = (
  cachedDueAt: Timestamp | null,
  now: Timestamp,
): Timestamp =>
  Math.min(Math.max(cachedDueAt ?? now, now), now + DOWNLOAD_EVERY_MS.max);
