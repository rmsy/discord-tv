import {
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from "react";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";
import { centre, scrollerOf } from "./scroll";

/**
 * What a control is, in either layout. A control that both layouts draw
 * carries the same `data-place` in each, as "Captions" does.
 */
type PlaceName =
  | "sound"
  | "captions"
  | "audio"
  | "pictureInPicture"
  | "fullScreen"
  | "guide"
  | "channels";

/** The props that mark a control as being at `place`. */
export const at = (place: PlaceName) => ({ "data-place": place });

/**
 * Where focus was, said so that the other layout can find its counterpart:
 * a control marked with `data-place`, the selected tab of the channels, or
 * a row of them, on the row itself or on its star (`data-control`).
 */
type Place =
  { place: string } | { tab: true } | { row: number; control: string };

/**
 * Keeps the viewer's place as the phone is turned. Each layout draws some
 * parts the other does not, such as the drawer sideways and the list of
 * channels upright. Focus on a part that goes would fall to the page's body,
 * and a screen reader would lose its place. This moves it to the same
 * control in the other layout, or else somewhere near: the channel on
 * screen in the list upright, or the Channels pill sideways.
 *
 * Spread what it returns on the phone's root, and give `under` the box that
 * holds the parts that change.
 */
export function useKeepPlace(
  under: RefObject<HTMLElement | null>,
  sideways: boolean,
) {
  /** The control focus is on in the phone, while it is. */
  const holding = useRef<Element | null>(null);
  /** The layout drawn last. */
  const was = useRef(sideways);
  /** A control in the drawer that focus moves to once the drawer has taken it. */
  const owed = useRef<HTMLElement | null>(null);

  // After every change, as a control can also go without the phone turning.
  useLayoutEffect(() => {
    const turned = was.current !== sideways;
    was.current = sideways;
    const lost = holding.current;
    if (!lost || lost.isConnected) return;
    // React sends no blur for what it removes, so the body has focus now.
    holding.current = null;
    const box = under.current;
    if (!turned || !box || document.activeElement !== document.body) return;

    const target = find(describe(lost), box, sideways);
    // A drawer that opens as the phone turns takes focus to its own first
    // stop afterwards, and hands it back to what had it on closing. So focus
    // on a row goes to the Channels pill first, for the drawer to hand back
    // to, and any but the pill is given back once the drawer has moved it.
    const opener = placed("channels", box);
    const inDrawer = target?.closest(`#${CHANNEL_DRAWER_ID}`);
    owed.current = target === opener ? null : target;
    reach(inDrawer && opener ? opener : target);
  });

  // After the drawer's own move, which is in an effect of a part inside this
  // and so comes first.
  useEffect(() => {
    const target = owed.current;
    owed.current = null;
    if (document.activeElement?.closest(`#${CHANNEL_DRAWER_ID}`)) {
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
function describe(lost: Element): Place | null {
  const place = lost.getAttribute("data-place");
  if (place) return { place };
  if (lost.getAttribute("role") === "tab") return { tab: true };
  const control = lost.getAttribute("data-control");
  const item = lost.closest('[role="listitem"]');
  if (control && item?.parentElement) {
    return { row: [...item.parentElement.children].indexOf(item), control };
  }
  // The drawer's close control, or the drawer itself.
  return null;
}

/** The counterpart of `place` in the layout drawn now, or somewhere near. */
function find(place: Place | null, box: HTMLElement, sideways: boolean) {
  // Sideways the drawer holds the channels, and upright the page, marked
  // `data-channel-list`. Both list the same ones, in the same order, on the
  // same tab, so a row's place in one is its place in the other.
  const list = box.querySelector(
    sideways ? `#${CHANNEL_DRAWER_ID}` : "[data-channel-list]",
  );
  const rows = list?.querySelectorAll('[role="list"] > [role="listitem"]');
  const tab = list?.querySelector('[role="tab"][aria-selected="true"]');
  const row = (index: number, control = "row") =>
    rows?.[index]?.querySelector(`[data-control="${control}"]`);

  function counterpart() {
    if (!place) return null;
    if ("place" in place) return placed(place.place, box);
    if ("tab" in place) return tab;
    return row(place.row, place.control);
  }

  const near = sideways
    ? // The way to the channels.
      [placed("channels", box)]
    : // The channel on screen, as the drawer would open on it, else the top.
      [
        list?.querySelector('[data-control="row"][aria-current="true"]'),
        row(0),
        tab,
        // A guide that lies over the page.
        box.querySelector('[role="dialog"]'),
      ];

  return [counterpart(), ...near].find(reachable) ?? null;
}

const placed = (place: string, box: HTMLElement) =>
  box.querySelector(`[data-place="${place}"]`);

/** Whether a control can take focus: it is not in a part that is inert. */
function reachable(
  control: Element | null | undefined,
): control is HTMLElement {
  return (
    control instanceof HTMLElement &&
    !control.closest("[inert]") &&
    !control.matches(":disabled")
  );
}

/** Focuses a control, and brings it into view in the box that scrolls it. */
function reach(control: Element | null | undefined) {
  if (!(control instanceof HTMLElement) || !control.isConnected) return;
  control.focus({ preventScroll: true });
  const scroller = scrollerOf(control);
  if (scroller) centre(scroller, control, { unlessInView: true });
}
