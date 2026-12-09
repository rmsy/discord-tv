/**
 * Hands focus back as a layer that held it leaves: to `before`, what had
 * focus before the layer took it, unless focus has already gone somewhere
 * else meanwhile, or `before` is inside the layer itself.
 *
 * With nothing to go back to, as when the page opens on the tuning screen,
 * the browser would start the next Tab from where the layer was. The layers
 * come last in the page, so that Tab would leave it. The next Tab starts
 * from the top of the page instead, and focus is left on nothing.
 */
export function handFocusBack(before: Element | null, layer: HTMLElement) {
  const now = document.activeElement;
  const stranded = now === document.body || layer.contains(now);
  if (!stranded) return;
  const back =
    before instanceof HTMLElement &&
    before !== document.body &&
    before.isConnected &&
    !layer.contains(before);
  if (back) before.focus({ preventScroll: true });
  else startTabFromTop();
}

/** Focuses the page itself, and lets go at once: Tab starts from there. */
function startTabFromTop() {
  const { body } = document;
  const focusable = body.hasAttribute("tabindex");
  if (!focusable) body.tabIndex = -1;
  body.focus({ preventScroll: true });
  body.blur();
  if (!focusable) body.removeAttribute("tabindex");
}
