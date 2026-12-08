/** The nearest box that scrolls an element up and down, if there is one. */
export function scrollerOf(element: Element) {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  }
  return null;
}

/**
 * Scrolls `scroller` so that `element` is in its middle. `scrollIntoView`
 * would also move whatever else can scroll, the screen behind included.
 * With `unlessInView`, an element already wholly in view is left where it is.
 */
export function centre(
  scroller: Element,
  element: Element,
  { unlessInView = false } = {},
) {
  const { top, bottom } = element.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  if (unlessInView && top >= view.top && bottom <= view.bottom) return;
  scroller.scrollTop += (top + bottom) / 2 - (view.top + view.bottom) / 2;
}
