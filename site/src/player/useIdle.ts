import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { Controls } from "./PlayerScreen";

/** How long the viewer is still before the chrome asks to hide. */
export const IDLE_MS = 6000;

export interface IdleOptions {
  /** What the page has the chrome at now. */
  controls: Controls;
  /** Stay shown however still the viewer is, as while a panel is open. */
  hold: boolean;
  setControls: (controls: Controls) => void;
  /**
   * A finger's tap on the picture, where there is no control, hides the
   * chrome at once while it shows, as the same tap brings it back. Left
   * out, as on a desktop, a click on the picture only keeps it up.
   */
  tapHides?: boolean;
}

/**
 * Asks for the chrome to hide once the viewer has been still for `IDLE_MS`,
 * and to come back when the pointer moves or presses, a key is pressed or
 * focus moves. With `tapHides`, a finger's tap on the picture also hides it.
 *
 * It does not ask to hide while the mouse rests on a control inside `root`:
 * the viewer is about to use it.
 */
export function useIdle(
  root: RefObject<HTMLElement | null>,
  { controls, hold, setControls, tapHides = false }: IdleOptions,
) {
  // Where the pointer last was, and whether its last press, as a tap on
  // the picture, would hide the chrome. It outlives the effect below, which
  // starts again each time the chrome shows or hides or is let go.
  const pointer = useRef({ at: "", onControl: false, hidesOnClick: false });
  const ask = useEffectEvent(setControls);

  useEffect(() => {
    const last = pointer.current;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function rest() {
      clearTimeout(timer);
      if (controls === "hidden") return;
      timer = setTimeout(() => {
        if (hold || last.onControl) rest();
        else ask("hidden");
      }, IDLE_MS);
    }

    function stir() {
      if (controls === "hidden") ask("shown");
      rest();
    }

    function onPointerMove(event: PointerEvent) {
      const mouse = event.pointerType === "mouse";
      // A finger does not hover: it would count as resting there for good.
      last.onControl =
        mouse &&
        event.target instanceof Node &&
        (root.current?.contains(event.target) ?? false);

      // A browser reports a move when the page changes under a pointer that
      // is still, as it does when the chrome fades. That is not the viewer.
      // The place on the screen, which stays put when the page moves under the
      // pointer. Where it is 0,0, as Playwright's WebKit gives for every move,
      // the place in the page stands in.
      const { screenX, screenY, clientX, clientY } = event;
      const at =
        screenX || screenY
          ? `${screenX},${screenY}`
          : `page ${clientX},${clientY}`;
      if (at === last.at) return;
      last.at = at;

      // A finger brings the chrome back with a tap, which arrives as a click
      // on the picture. Coming back any sooner would put a control the viewer
      // could not see under the finger before it lifts.
      if (controls === "shown" || mouse) stir();
    }

    // Decided as the finger goes down: by the time its click arrives the
    // chrome may have hidden on its own, or been let go by a menu or panel
    // that the press closed, and the click may then land on the picture.
    function onPointerDown(event: PointerEvent) {
      last.hidesOnClick =
        tapHides &&
        event.pointerType !== "mouse" &&
        controls === "shown" &&
        !hold;
    }

    // A press that ends in no click, as a drag or a long press does, is
    // forgotten, so that it cannot decide a later click.
    function forgetPress() {
      last.hidesOnClick = false;
    }

    function onClick(event: MouseEvent) {
      const hides = last.hidesOnClick;
      forgetPress();
      // The picture itself: a control, a panel or a prompt over it is not.
      // Only those take a press over the picture, and the captions pass it
      // on (`pointer-events` in the phone's and the picture's styles), so a
      // tap where there is no control lands on the video.
      if (hides && event.target instanceof HTMLVideoElement) {
        if (controls === "shown") ask("hidden");
      } else {
        stir();
      }
    }

    function onLeave() {
      last.onControl = false;
    }

    const listening = new AbortController();
    const { signal } = listening;
    // On the way down, so a control that keeps an event to itself still counts.
    const options = { capture: true, signal };
    document.addEventListener("pointermove", onPointerMove, options);
    document.addEventListener("pointerdown", onPointerDown, options);
    document.addEventListener("pointercancel", forgetPress, options);
    document.addEventListener("click", onClick, options);
    document.addEventListener("keydown", stir, options);
    // Not the page itself taking focus for a moment as a layer leaves with
    // nothing to hand it back to (`handFocusBack`): that is not the viewer.
    document.addEventListener(
      "focusin",
      (event) => {
        if (event.target !== document.body) stir();
      },
      options,
    );
    // Not on the way down: that would hear the pointer leave any element.
    document.documentElement.addEventListener("pointerleave", onLeave, {
      signal,
    });
    rest();

    return () => {
      clearTimeout(timer);
      listening.abort();
    };
  }, [root, controls, hold, tapHides]);
}
