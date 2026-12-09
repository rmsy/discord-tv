import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { handFocusBack } from "./focus";
import { useHeld, usePresence } from "./usePresence";

/** What Tab stops on. A control with `tabindex="-1"` is not a stop. */
const TAB_STOPS = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]",
]
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(",");

/** The overlays that are open, oldest first. Keys belong to the last one. */
const openOverlays: symbol[] = [];

export interface DialogOptions {
  open: boolean;
  /** The accessible name. */
  label: string;
  /** For the `aria-controls` of the control that opens it. */
  id?: string;
  /** Called on Esc, and on a press outside when that is on. Leave it out for
   * an overlay the viewer has to answer. */
  onClose?: () => void;
  /** Keep focus inside while it is open. */
  modal?: boolean;
  /** A press outside closes it. For a modal one, it presses nothing else. */
  closeOnOutsidePress?: boolean;
}

/**
 * What every overlay shares: it is a named dialog, focus moves into it when
 * it opens and back when it closes, Esc closes the one on top, and it stays
 * in the page long enough to animate away, still named as it was.
 *
 * Focus lands on the overlay itself, or on the control inside it that carries
 * `data-autofocus`.
 *
 * Spread `dialogProps` on the element that holds the content, and render
 * nothing while `mounted` is false.
 */
export function useDialog({
  open,
  label,
  id,
  onClose,
  modal = false,
  closeOnOutsidePress = false,
}: DialogOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const { mounted, leaving, presenceProps } = usePresence(ref, open);
  const name = useHeld(label, !open);
  // In this order, so that on closing the modal's hold on focus is let go
  // before focus is handed back to the page.
  useTopmostKeys(ref, { open, id, onClose, modal, closeOnOutsidePress });
  useFocusHandoff(ref, open);

  return {
    mounted,
    leaving,
    dialogProps: {
      ref,
      id,
      role: "dialog",
      "aria-label": name,
      "aria-modal": modal || undefined,
      tabIndex: -1,
      inert: leaving,
      ...presenceProps,
    },
  } as const;
}

/**
 * Moves focus into the overlay when it opens, and back when it closes. With
 * nothing to go back to, the next Tab starts from the top of the page.
 */
function useFocusHandoff(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;

    const opener = document.activeElement;
    if (!panel.contains(opener)) {
      const first = panel.querySelector<HTMLElement>("[data-autofocus]");
      (first ?? panel).focus({ preventScroll: true });
    }

    return () => handFocusBack(opener, panel);
  }, [ref, open]);
}

function useTopmostKeys(
  ref: RefObject<HTMLElement | null>,
  {
    open,
    id,
    onClose,
    modal,
    closeOnOutsidePress,
  }: Omit<DialogOptions, "label">,
) {
  /** Closes it, unless the key is only being held down. Says if it can close. */
  const close = useEffectEvent((held = false) => {
    if (!held) onClose?.();
    return onClose !== undefined;
  });

  useEffect(() => {
    if (!open) return;

    const self = Symbol();
    openOverlays.push(self);
    const onTop = () => openOverlays.at(-1) === self;

    function onKeyDown(event: KeyboardEvent) {
      if (!onTop()) return;
      if (event.key === "Escape" && close(event.repeat)) {
        // One press closes one overlay, and no page shortcut sees it.
        event.preventDefault();
        event.stopPropagation();
      } else if (event.key === "Tab" && modal && ref.current) {
        keepTabInside(event, ref.current);
      }
    }

    function onPointerDown(event: PointerEvent) {
      if (!closeOnOutsidePress || !onTop()) return;
      const target = event.target;
      if (!(target instanceof Element) || ref.current?.contains(target)) return;
      // The control that opened it closes it too. That press is left to the
      // control, or it would close here and open again there. A control that
      // names another overlay in `aria-controls` is not this one's.
      const opener = target.closest('[aria-expanded="true"]');
      const controls = opener?.getAttribute("aria-controls");
      if (opener && (!controls || controls === id)) return;
      if (close() && modal) swallowNextClick(event);
    }

    function onFocusIn(event: FocusEvent) {
      const panel = ref.current;
      if (!modal || !onTop() || !panel) return;
      if (event.target instanceof Node && !panel.contains(event.target)) {
        panel.focus({ preventScroll: true });
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
      openOverlays.splice(openOverlays.indexOf(self), 1);
    };
  }, [ref, open, id, modal, closeOnOutsidePress]);
}

/** How long after a press lifts its click may still come. */
const CLICK_AFTER_LIFT_MS = 1000;

/** Ends the wait for the click being kept from the page, if any. */
let endWait: (() => void) | undefined;

/**
 * Keeps the click that ends a primary press from the control under it. A
 * press outside closes the overlay as it goes down, so a press that outlasts
 * the overlay's leaving fade lifts, and clicks, where nothing covers the page.
 *
 * Listeners on the document that heard the click on the way down before
 * this one still hear it. What comes next without a click, a new press, a
 * key or a scroll that took the press over, ends the wait, and so does a
 * press that lifted a while ago with no click after it. Call it from the
 * press's `pointerdown`; called again for the same press, it waits once.
 */
export function swallowNextClick(press: PointerEvent) {
  if (press.button !== 0) return;
  endWait?.();
  const waiting = new AbortController();
  const options = { capture: true, signal: waiting.signal };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    waiting.abort();
  };
  endWait = stop;
  document.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      stop();
    },
    options,
  );
  for (const type of ["pointerdown", "pointercancel", "keydown"]) {
    document.addEventListener(type, stop, options);
  }
  document.addEventListener(
    "pointerup",
    () => {
      clearTimeout(timer);
      timer = setTimeout(stop, CLICK_AFTER_LIFT_MS);
    },
    options,
  );
}

function keepTabInside(event: KeyboardEvent, panel: HTMLElement) {
  const stops = [...panel.querySelectorAll<HTMLElement>(TAB_STOPS)];
  const first = stops[0];
  const last = stops.at(-1);
  const active = document.activeElement;

  if (!first || !last) {
    event.preventDefault();
    panel.focus();
  } else if (event.shiftKey && (active === first || active === panel)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}
