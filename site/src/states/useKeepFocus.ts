import { useEffect, type RefObject } from "react";

/**
 * While `active`, focus sits on the element and cannot be moved behind it:
 * to anything earlier in the page, which a layer that fills the screen
 * covers. What comes after it, such as a prompt raised over it, is left
 * alone. When it stops, focus goes back where it was, if it has not gone
 * somewhere else meanwhile.
 *
 * The overlays in `ui/` do this for a dialog. A full page state is not one:
 * the page's own keys still work under it.
 */
export function useKeepFocus(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    const layer = ref.current;
    if (!active || !layer) return;

    const before = document.activeElement;
    layer.focus({ preventScroll: true });

    function onFocusIn(event: FocusEvent) {
      const target = event.target;
      if (!layer || !(target instanceof Node)) return;
      const behind =
        layer.compareDocumentPosition(target) &
        Node.DOCUMENT_POSITION_PRECEDING;
      if (behind && !layer.contains(target))
        layer.focus({ preventScroll: true });
    }

    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      const now = document.activeElement;
      const stranded = now === document.body || layer.contains(now);
      if (stranded && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [ref, active]);
}
