// Helpers that build fixture guides. The server's own guide model is
// server/core/guide.ts (ticket 15); this is only enough to write fixtures.
import type { NowNext, Programme, Timestamp } from "../index";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/**
 * The moment every scene is drawn at: Monday, December 7, 2026 at 8:52 PM in
 * Chicago, the clock on the guide screen in `design/`.
 */
export const NOW: Timestamp = at(7, "20:52");

/** A time on a day of December 2026, on Chicago's clock (UTC-6). */
export function at(day: number, time: string): Timestamp {
  return Date.parse(`2026-12-${String(day).padStart(2, "0")}T${time}:00-06:00`);
}

/** One programme: its length in minutes, its title and perhaps a subtitle. */
type Entry = readonly [minutes: number, title: string, subtitle?: string];

/** Lays programmes end to end, starting at `from`. */
export function lineUp(
  from: Timestamp,
  entries: readonly Entry[],
): Programme[] {
  let startsAt = from;
  return entries.map(([minutes, title, subtitle]) => {
    const programme = {
      title,
      subtitle: subtitle ?? null,
      startsAt,
      endsAt: startsAt + minutes * MINUTE,
    };
    startsAt = programme.endsAt;
    return programme;
  });
}

const titles = [
  "Morning Line",
  "The Daily Table",
  "Coast to Coast",
  "House Calls",
  "Paper Trail",
  "Second Wind",
  "Garden Hour",
  "Harbor Lights",
  "Field Notes",
  "The Workshop",
  "Open Road",
  "Kitchen Table",
  "River Watch",
  "The Long Weekend",
  "Good Company",
  "Weather Window",
  "Local Legends",
  "Sunday Drive",
  "Two Left Feet",
  "The Bench",
];
const lengths = [30, 30, 60, 30, 60, 120, 60, 30];

/**
 * Invented programmes from `from` until `until`, different for each `seed`
 * and the same on every run.
 */
export function fill(
  from: Timestamp,
  until: Timestamp,
  seed: number,
): Programme[] {
  const entries: Entry[] = [];
  let left = (until - from) / MINUTE;
  for (let step = 0; left > 0; step++) {
    // The last programme is cut to end exactly at `until`.
    const length = Math.min(
      lengths[(seed + step) % lengths.length] ?? 30,
      left,
    );
    const title = titles[(seed * 7 + step * 3) % titles.length] ?? "Programme";
    entries.push([length, title]);
    left -= length;
  }
  return lineUp(from, entries);
}

export function nowNext(
  programmes: readonly Programme[],
  now: Timestamp,
): NowNext {
  const index = programmes.findIndex(
    (programme) => programme.startsAt <= now && now < programme.endsAt,
  );
  return {
    now: programmes[index] ?? null,
    next: index === -1 ? null : (programmes[index + 1] ?? null),
  };
}

/** The programmes that are on at some point between `from` and `to`. */
export function inWindow(
  programmes: readonly Programme[],
  from: Timestamp,
  to: Timestamp,
): Programme[] {
  return programmes.filter(
    (programme) => programme.startsAt < to && programme.endsAt > from,
  );
}
