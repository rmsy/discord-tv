import type {
  ChannelNowNext,
  ChannelNumber,
  GuideResponse,
  Programme,
  Timestamp,
} from "@discord-tv/shared";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { clock } from "./clock";
import styles from "./GuideGrid.module.css";
import {
  firstCell,
  halfHours,
  hasCell,
  isMoveKey,
  isOnNow,
  moveFrom,
  place,
  sameCell,
  slotsFrom,
  type Cell,
} from "./timeline";

export interface GuideGridProps {
  /** The day it shows, such as "Today". */
  label: string;
  window: GuideResponse;
  /** Every channel, for the names beside the rows. */
  channels: ChannelNowNext[];
  /** The channel on screen. */
  current: ChannelNumber | null;
  now: Timestamp;
  onTune: (channel: ChannelNumber) => void;
}

/**
 * Measures along the timeline, counted in slots. The stylesheet turns them
 * into lengths.
 */
const measures = (
  slots: Partial<Record<"--slots" | "--start" | "--span" | "--at", number>>,
) => slots as CSSProperties;

/** The programme an event happened on: its button, and what the button says of it. */
function programmeAt(target: EventTarget) {
  const button =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-channel]")
      : null;
  const { channel, startsAt } = button?.dataset ?? {};
  if (!button || !channel || !startsAt) return null;
  const cell: Cell = { channel, startsAt: Number(startsAt) };
  return { button, cell, onNow: "onNow" in button.dataset };
}

/** A time of day in two parts: "8:30" and, on a 12 hour clock, "PM". */
function timeParts(moment: Timestamp) {
  const parts = clock.formatToParts(moment);
  return {
    bare: parts
      .filter((part) => part.type !== "dayPeriod")
      .map((part) => part.value)
      .join("")
      .trim(),
    period: parts.find((part) => part.type === "dayPeriod")?.value,
  };
}

/**
 * The times along the axis. The canvas writes "8:30" for an evening. They
 * say AM or PM only when the window has both, as a whole day does.
 */
function axisTimes(from: Timestamp, to: Timestamp) {
  const both = timeParts(from).period !== timeParts(to - 1).period;
  return halfHours(from, to).map((mark) => ({
    mark,
    time: both ? clock.format(mark) : timeParts(mark).bare,
  }));
}

/**
 * How far to scroll along one way so that something lies between two edges,
 * given how far its start is past the near edge and its end past the far
 * one. As little as it takes, and nothing for what already fills the view.
 */
function intoView(start: number, end: number): number {
  if (start < 0 && end < 0) return Math.max(start, end);
  if (start > 0 && end > 0) return Math.min(start, end);
  return 0;
}

/**
 * Moves focus to a programme and brings it into view, clear of the channel
 * names and the times. Browsers differ on how far taking focus scrolls, and
 * `scrollIntoView` can move the screen behind the sheet, so the grid scrolls
 * itself, by the `scroll-padding` its stylesheet sets.
 */
function goTo(view: HTMLElement | null, button: HTMLElement | null) {
  if (!view || !button) return;
  button.focus({ preventScroll: true });
  const style = getComputedStyle(view);
  const pad = (side: string) =>
    parseFloat(style.getPropertyValue(`scroll-padding-${side}`)) || 0;
  const box = view.getBoundingClientRect();
  const at = button.getBoundingClientRect();
  view.scrollLeft += intoView(
    at.left - box.left - pad("left"),
    at.right - box.right + pad("right"),
  );
  view.scrollTop += intoView(
    at.top - box.top - pad("top"),
    at.bottom - box.bottom + pad("bottom"),
  );
}

/**
 * One window of the guide: a row for each channel under a time axis, with
 * every programme a button as wide as it is long. It scrolls both ways, and
 * the channel names and the times stay in view.
 *
 * To the keyboard it is one stop. The arrow keys, Home and End move over the
 * programmes from there.
 */
export function GuideGrid({
  label,
  window: { from, to, channels: rows },
  channels,
  current,
  now,
  onTune,
}: GuideGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  /** The cell the keyboard last went to, while the guide still holds it. */
  const [visited, setVisited] = useState<Cell | null>(null);
  const stop =
    visited && hasCell(rows, visited) ? visited : firstCell(rows, current, now);
  /** The time Up and Down keep to, and the cell they last landed on. */
  const column = useRef<{ cell: Cell; time: Timestamp } | null>(null);

  /** The button the keyboard is on, until focus goes somewhere else. */
  const held = useRef<HTMLElement | null>(null);

  // It opens with the row the keyboard starts on one row from the top, as
  // drawn, wherever that channel is in the list.
  useLayoutEffect(() => {
    const view = scroller.current;
    const above = view
      ?.querySelector("[data-autofocus]")
      ?.closest('[role="row"]')?.previousElementSibling;
    const first = view?.querySelector('[role="row"]');
    if (view && above instanceof HTMLElement && first instanceof HTMLElement) {
      view.scrollTop = above.offsetTop - first.offsetTop;
    }
  }, []);

  // A programme that leaves the guide while the keyboard is on it would
  // leave the keys to the page. The keyboard goes on from the stop instead.
  useEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (document.activeElement === document.body) {
      const view = scroller.current;
      goTo(view, view?.querySelector("[data-autofocus]") ?? null);
    }
  });

  function onFocus(event: FocusEvent) {
    const programme = programmeAt(event.target);
    if (!programme) return;
    held.current = programme.button;
    setVisited(programme.cell);
    // Up and Down keep their time only while they are what moves the focus.
    if (column.current && !sameCell(column.current.cell, programme.cell)) {
      column.current = null;
    }
  }

  function onBlur(event: FocusEvent) {
    const button = programmeAt(event.target)?.button;
    // Some browsers say a button lost focus as it is taken out of the page.
    // Once the page has settled, one that is still there was left by choice.
    queueMicrotask(() => {
      if (button?.isConnected && held.current === button) held.current = null;
    });
  }

  // One handler for every programme, so that a row's props do not change
  // with the page's actions. Only a programme that is on now can be chosen.
  function onClick(event: MouseEvent) {
    const programme = programmeAt(event.target);
    if (programme?.onNow) onTune(programme.cell.channel);
  }

  function onKeyDown(event: KeyboardEvent) {
    // With a modifier the key is the browser's, as in Alt and Left for back.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const programme = programmeAt(event.target);
    if (!programme || !isMoveKey(event.key)) return;
    // The key is spent here even at an edge, so a page shortcut on the same
    // key stays quiet and the grid does not scroll away from the focus.
    event.preventDefault();
    event.stopPropagation();

    const { cell, onNow } = programme;
    const kept = column.current;
    // From what is on now, Up and Down go to what is on now.
    const time =
      kept && sameCell(kept.cell, cell)
        ? kept.time
        : Math.max(onNow ? now : cell.startsAt, from);
    const next = moveFrom(rows, cell, event.key, time);
    if (!next) return;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    column.current = vertical ? { cell: next, time } : null;
    const view = scroller.current;
    const button = view?.querySelector<HTMLElement>(
      `[data-channel="${next.channel}"][data-starts-at="${next.startsAt}"]`,
    );
    goTo(view, button ?? null);
  }

  const names = new Map(channels.map(({ number, name }) => [number, name]));
  const present = from <= now && now < to ? slotsFrom(from, now) : null;

  return (
    <div ref={scroller} className={styles.scroller}>
      {/* The keys are for moving between the buttons inside it. */}
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
      <div
        role="grid"
        aria-label={label}
        className={styles.grid}
        style={measures({ "--slots": slotsFrom(from, to) })}
        onClick={onClick}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      >
        <div aria-hidden className={styles.axis}>
          <div className={styles.corner} />
          <div className={styles.times}>
            {axisTimes(from, to).map(({ mark, time }) => (
              <span
                key={mark}
                className={styles.time}
                style={measures({ "--start": slotsFrom(from, mark) })}
              >
                {time}
              </span>
            ))}
            {present !== null && (
              <div
                className={styles.present}
                style={measures({ "--at": present })}
              />
            )}
          </div>
        </div>

        {rows.map(({ number, programmes }) => (
          <Row
            key={number}
            number={number}
            name={names.get(number) ?? null}
            programmes={programmes}
            from={from}
            to={to}
            onNowAt={
              programmes.find((programme) => isOnNow(programme, now))
                ?.startsAt ?? null
            }
            current={number === current}
            stopAt={stop?.channel === number ? stop.startsAt : null}
          />
        ))}

        {present !== null && (
          <div
            aria-hidden
            data-present
            className={styles.presentLine}
            style={measures({ "--at": present })}
          />
        )}
      </div>
    </div>
  );
}

interface RowProps {
  number: ChannelNumber;
  /** Null for a channel the list of channels does not have. */
  name: string | null;
  programmes: readonly Programme[];
  from: Timestamp;
  to: Timestamp;
  /** When the programme that is on now started. Null when none is. */
  onNowAt: Timestamp | null;
  /** This is the channel on screen. */
  current: boolean;
  /** The programme of this row that Tab stops on, by its start. */
  stopAt: Timestamp | null;
}

/**
 * One channel. Its props change only when a programme starts or ends or the
 * keyboard moves, so the clock ticking does not draw every row again.
 */
const Row = memo(function Row({
  number,
  name,
  programmes,
  from,
  to,
  onNowAt,
  current,
  stopAt,
}: RowProps) {
  return (
    <div role="row" className={styles.row}>
      <div role="rowheader" className={styles.channel}>
        <span className={styles.number}>{number}</span>{" "}
        {name !== null && <span className={styles.name}>{name}</span>}
      </div>
      <div className={styles.track}>
        {programmes.map((programme) => {
          const { title, startsAt, endsAt } = programme;
          const { start, span } = place(programme, from, to);
          const onNow = startsAt === onNowAt;
          const stop = startsAt === stopAt;
          const label = `${title}, ${clock.format(startsAt)} to ${clock.format(endsAt)}`;
          return (
            <div
              key={startsAt}
              role="gridcell"
              className={styles.cell}
              style={measures({ "--start": start, "--span": span })}
            >
              <button
                type="button"
                className={styles.programme}
                aria-label={label}
                title={label}
                // A later programme does nothing yet.
                aria-disabled={!onNow || undefined}
                aria-current={(onNow && current) || undefined}
                data-on-now={onNow || undefined}
                data-channel={number}
                data-starts-at={startsAt}
                data-autofocus={stop || undefined}
                tabIndex={stop ? 0 : -1}
              >
                <span className={styles.title}>{title}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
});
