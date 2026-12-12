import { useEffect, useState, type CSSProperties } from "react";

/**
 * The layer a screen draws the captions in, over the shades the chrome is
 * read against, and how far up they move to clear the chrome's bottom block.
 *
 * The chrome gives the block only while it is in sight: the controls show
 * and no panel has taken its place. It is measured from the layer's bottom
 * edge each time either changes size, which is when the block gains a line,
 * wraps or moves beside the drawer, and when the window changes size.
 */
export function useCaptionLayer() {
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [bottom, setBottom] = useState<HTMLDivElement | null>(null);
  // Kept with the block it was measured from, so a block given again is
  // not placed by an old measure before it has been measured.
  const [measured, setMeasured] = useState<{
    block: HTMLDivElement;
    clearance: number;
  } | null>(null);

  useEffect(() => {
    // jsdom has no layout, and no ResizeObserver.
    if (!layer || !bottom || typeof ResizeObserver === "undefined") return;
    // It calls this once as soon as it observes, and at each change after.
    const observer = new ResizeObserver(() =>
      setMeasured({
        block: bottom,
        clearance:
          layer.getBoundingClientRect().bottom -
          bottom.getBoundingClientRect().top,
      }),
    );
    observer.observe(layer);
    observer.observe(bottom);
    return () => observer.disconnect();
  }, [layer, bottom]);

  const clearance =
    layer && bottom && measured?.block === bottom ? measured.clearance : 0;
  return {
    layer,
    /** For the layer's element. */
    placeLayer: setLayer,
    /** For the chrome's bottom block, while it is in sight. */
    placeBottom: setBottom,
    /** For the layer's element: `Picture.module.css` reads it. */
    style:
      clearance > 0
        ? ({
            "--caption-lift": `calc(${clearance}px + var(--space-16))`,
          } as CSSProperties)
        : undefined,
  };
}
