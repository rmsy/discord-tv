import {
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from "react";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";

/**
 * What a control is, in either layout. A control that both layouts draw
 * carries the same `data-place` in each, as "Captions" does.
 */
export type PlaceName =
  | "sound"
  | "captions"
  | "audio"
  | "pictureInPicture"
  | "fullScreen"
  | "guide"
  | "channels";

/** The props that mark a control as being at `place`. */
export const at = (place: PlaceName) => ({ "data-place": place });

/** Where focus was, said so that the other layout can find its counterpart. */
type Place =
  { place: string } | { tab: true } | { row: number; star: boolean } | null;

/**
 * Keeps the viewer's place as the phone is turned. Each layout draws some
 * parts the other does not, such as the drawer sideways and the list of
 * channels upright. Focus on a part that goes would fall to the page's body,
 * and a screen reader would lose its place. This moves it to the same
 * control in the other layout, or else somewhere near: the channel on
 * screen in the list upright, or the Channels pill sideways.
 *
 * Spread `onFocus` and `onBlur` on the phone's root, and give `under` the box
 * that holds the parts that change.
 */
export function useKeepPlace(
  under: RefObject<HTMLElement | null>,
  sideways: boolean,
) {
  /** The control focus is on in the phone, while it is. */
  const holding = useRef<Element | null>(null);
  /** A control in the drawer that focus moves to once the drawer has taken it. */
  const owed = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const lost = holding.current;
    const box = under.current;
    // React sends no blur for what it removes, so the body has focus now.
    if (!lost || lost.isConnected || !box) return;
    if (document.activeElement !== document.body) return;
    holding.current = null;

    const target = find(describe(lost), box, sideways);
    // A drawer that opens takes focus to its own first stop, and hands it
    // back to what had it on closing. So that it hands it back to the
    // Channels pill, focus goes there first, and on to the row afterwards.
    const drawer = target?.closest(`#${CHANNEL_DRAWER_ID}`);
    const opener = drawer && pill("channels", box);
    if (opener) {
      owed.current = target;
      reach(opener);
    } else if (target) {
      reach(target);
    }
  }, [under, sideways]);

  // After the drawer's own move, which is in an effect of a part inside this.
  useEffect(() => {
    const target = owed.current;
    owed.current = null;
    const drawer = target?.closest(`#${CHANNEL_DRAWER_ID}`);
    if (target?.isConnected && drawer?.contains(document.activeElement)) {
      reach(target);
    }
  }, [sideways]);

  return {
    onFocus: (event: FocusEvent) => {
      holding.current = event.target;
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node && event.currentTarget.contains(next))) {
        holding.current = null;
      }
    },
  };
}

/** Says where a control that has gone was, from what is left of it. */
function describe(lost: Element): Place {
  const place = lost.getAttribute("data-place");
  if (place) return { place };
  if (lost.getAttribute("role") === "tab") return { tab: true };
  const item = lost.closest('[role="listitem"]');
  if (item?.parentElement) {
    return {
      row: [...item.parentElement.children].indexOf(item),
      star: lost !== item.querySelector("button"),
    };
  }
  // The drawer's close control, or the drawer itself.
  return null;
}

/** The counterpart of `place` in the layout drawn now, or somewhere near. */
function find(place: Place, box: HTMLElement, sideways: boolean) {
  // Sideways the drawer holds the channels, and upright the page, marked
  // `data-channel-list`. Both list the same ones, in the same order, on the
  // same tab, so a row's place in one is its place in the other.
  const list = box.querySelector(
    sideways ? `#${CHANNEL_DRAWER_ID}` : "[data-channel-list]",
  );
  const rows = [
    ...(list?.querySelectorAll('[role="list"] > [role="listitem"]') ?? []),
  ];
  const tab = list?.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  const row = (index: number, star = false) =>
    rows[index]?.querySelectorAll("button")[star ? 1 : 0];

  const counterpart =
    place === null
      ? undefined
      : "place" in place
        ? box.querySelector<HTMLElement>(`[data-place="${place.place}"]`)
        : "tab" in place
          ? tab
          : row(place.row, place.star);

  const near = sideways
    ? // The way to the channels.
      [pill("channels", box)]
    : // The channel on screen, as the drawer would open on it, else the top.
      [
        list?.querySelector<HTMLElement>(
          '[role="listitem"] [aria-current="true"]',
        ),
        row(0),
        tab,
        // A guide that lies over the page.
        box.querySelector<HTMLElement>('[role="dialog"]'),
      ];

  return [counterpart, ...near].find(reachable) ?? null;
}

const pill = (place: PlaceName, box: HTMLElement) =>
  box.querySelector<HTMLElement>(`[data-place="${place}"]`);

/** Whether a control is in the page and can take focus. */
function reachable(
  control: Element | null | undefined,
): control is HTMLElement {
  return (
    control instanceof HTMLElement &&
    control.isConnected &&
    !control.closest("[inert]") &&
    !control.matches(":disabled")
  );
}

/**
 * Focuses a control, and brings it into view in the box that scrolls it, if
 * it is not. `scrollIntoView`, and focus that scrolls, would also move
 * whatever else can scroll, the screen behind included.
 */
function reach(control: HTMLElement) {
  control.focus({ preventScroll: true });
  const scroller = scrollerOf(control);
  if (!scroller) return;
  const { top, bottom } = control.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  if (top >= view.top && bottom <= view.bottom) return;
  scroller.scrollTop += (top + bottom) / 2 - (view.top + view.bottom) / 2;
}

/** The nearest box that scrolls an element up and down, if there is one. */
function scrollerOf(element: Element) {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}
