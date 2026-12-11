// Where things sit on the guide's timeline, and how the keyboard moves over
// it. Pure: the sheet passes the window and the clock in.
import type {
  ChannelNumber,
  GuideChannel,
  Programme,
  Timestamp,
} from "@discord-tv/shared";

/** The timeline is measured in half hours: one is a slot. */
const SLOT = 30 * 60_000;

/** The half hours the time axis marks, from the first one in the window. */
export function halfHours(from: Timestamp, to: Timestamp): Timestamp[] {
  const marks: Timestamp[] = [];
  for (let mark = Math.ceil(from / SLOT) * SLOT; mark < to; mark += SLOT) {
    marks.push(mark);
  }
  return marks;
}

/** How far a moment is along the timeline, in slots from the window's start. */
export function slotsFrom(from: Timestamp, moment: Timestamp): number {
  return (moment - from) / SLOT;
}

/**
 * Where a programme is drawn, in slots from the window's start. Only the
 * part of it inside the window counts.
 */
export function place(
  programme: Programme,
  from: Timestamp,
  to: Timestamp,
): { start: number; span: number } {
  const start = Math.max(programme.startsAt, from);
  const end = Math.min(programme.endsAt, to);
  return { start: slotsFrom(from, start), span: slotsFrom(start, end) };
}

/**
 * The least of a programme the timeline draws. Less is narrower than a
 * programme's own edges, as the last minute of one that began before the
 * window is.
 */
const SHORTEST_DRAWN = 3 * 60_000;

/**
 * The rows with only the programmes the timeline draws: those with at
 * least `SHORTEST_DRAWN` of them inside the window. A row left as it was is
 * the same row.
 */
export function drawn(
  rows: readonly GuideChannel[],
  from: Timestamp,
  to: Timestamp,
): GuideChannel[] {
  return rows.map((row) => {
    const programmes = row.programmes.filter(
      ({ startsAt, endsAt }) =>
        Math.min(endsAt, to) - Math.max(startsAt, from) >= SHORTEST_DRAWN,
    );
    return programmes.length === row.programmes.length
      ? row
      : { ...row, programmes };
  });
}

export function isOnNow(programme: Programme, now: Timestamp): boolean {
  return programme.startsAt <= now && now < programme.endsAt;
}

/** A row as drawn, with what chooses its channel while what is on is not. */
export interface DrawnRow extends GuideChannel {
  /** The start of the programme drawn after the one on now, which is not. */
  standIn?: Timestamp;
}

/**
 * The drawn rows, `shown`, ready for `now`, so that every channel with
 * something on can be chosen from a programme that can be seen. While what
 * is on is too short to draw, the first programme drawn after it chooses
 * the channel in its place, if it starts within `SHORTEST_DRAWN` of the
 * end of what is on, whatever short ones lie between. Otherwise, as just
 * before the window ends, what is on is drawn after all. `listed` is the same rows with every programme, as `drawn` was given.
 */
export function readyFor(
  listed: readonly GuideChannel[],
  shown: readonly GuideChannel[],
  now: Timestamp,
): DrawnRow[] {
  return shown.map((row, index) => {
    const on = listed[index]?.programmes.find((programme) =>
      isOnNow(programme, now),
    );
    if (!on || row.programmes.includes(on)) return row;
    const after = row.programmes.find(({ startsAt }) => startsAt > on.startsAt);
    return after && after.startsAt - on.endsAt < SHORTEST_DRAWN
      ? { ...row, standIn: after.startsAt }
      : { ...row, programmes: [...row.programmes, on] };
  });
}

/** The programme of a row that chooses its channel, if one does. */
export function onNowIn(row: DrawnRow, now: Timestamp): Programme | undefined {
  return row.standIn === undefined
    ? row.programmes.find((programme) => isOnNow(programme, now))
    : row.programmes.find(({ startsAt }) => startsAt === row.standIn);
}

/** One programme of one channel. A channel has one programme at a time. */
export interface Cell {
  channel: ChannelNumber;
  startsAt: Timestamp;
}

export function sameCell(a: Cell, b: Cell): boolean {
  return a.channel === b.channel && a.startsAt === b.startsAt;
}

export function hasCell(rows: readonly GuideChannel[], cell: Cell): boolean {
  return rows.some(
    (row) =>
      row.number === cell.channel &&
      row.programmes.some((programme) => programme.startsAt === cell.startsAt),
  );
}

/**
 * The cell the keyboard starts on: what is on now on the channel on screen,
 * as `onNowIn` finds it. A channel with no programmes gives way to the
 * nearest one that has some, after it, then before it, and a channel with
 * nothing on now to its next programme, or else its first. Null when the
 * guide holds nothing.
 */
export function firstCell(
  rows: readonly DrawnRow[],
  current: ChannelNumber | null,
  now: Timestamp,
): Cell | null {
  const listed = (row: DrawnRow) => row.programmes.length > 0;
  const at = Math.max(
    rows.findIndex((row) => row.number === current),
    0,
  );
  const row = rows.slice(at).find(listed) ?? rows.slice(0, at).findLast(listed);
  const programme =
    (row && onNowIn(row, now)) ??
    row?.programmes.find(({ endsAt }) => endsAt > now) ??
    row?.programmes[0];
  return row && programme
    ? { channel: row.number, startsAt: programme.startsAt }
    : null;
}

const MOVE_KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
] as const;
export type MoveKey = (typeof MOVE_KEYS)[number];

export function isMoveKey(key: string): key is MoveKey {
  return (MOVE_KEYS as readonly string[]).includes(key);
}

/**
 * The cell a key moves to. Left and Right step along the channel, Home and
 * End go to its ends. Up and Down go to the nearest channel that has
 * programmes, to the one on at `time`, or the nearest one after it. Null
 * when there is nowhere to go.
 */
export function moveFrom(
  rows: readonly GuideChannel[],
  cell: Cell,
  key: MoveKey,
  time: Timestamp,
): Cell | null {
  const rowAt = rows.findIndex((row) => row.number === cell.channel);
  const programmes = rows[rowAt]?.programmes ?? [];
  const at = programmes.findIndex(
    (programme) => programme.startsAt === cell.startsAt,
  );
  if (at === -1) return null;

  let channel = cell.channel;
  let target: Programme | undefined;
  if (key === "ArrowUp" || key === "ArrowDown") {
    const step = key === "ArrowUp" ? -1 : 1;
    let next = rowAt + step;
    while (rows[next]?.programmes.length === 0) next += step;
    const row = rows[next];
    if (!row) return null;
    channel = row.number;
    target =
      row.programmes.find((programme) => programme.endsAt > time) ??
      row.programmes.at(-1);
  } else {
    target = {
      ArrowLeft: programmes[at - 1],
      ArrowRight: programmes[at + 1],
      Home: programmes[0],
      End: programmes.at(-1),
    }[key];
  }
  // Home and End at the end they go to stay where they are.
  if (!target || target === programmes[at]) return null;
  return { channel, startsAt: target.startsAt };
}
