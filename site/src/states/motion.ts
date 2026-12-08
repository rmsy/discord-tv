/** One part of the handoff: what it plays and for how long. */
interface Part {
  /** In milliseconds. */
  duration: number;
  keyframes: Keyframe[];
  /** Whether the last frame holds until the element leaves the page. */
  fill?: FillMode;
}

/**
 * The tuning handoff, 4b (D4). When the stream is ready the picture settles
 * in while the channel number and the lines under it fade out together,
 * gone before the picture has settled. Every timing and the easing are here
 * and nowhere else: `Handoff` and `Tuning` play exactly this. The easing is
 * the curve D4 names, the same one `--ease-standard` gives the overlays.
 */
export const HANDOFF: {
  easing: string;
  /** The picture settling in. */
  picture: Part;
  /** The tuning screen leaving, from the moment the picture starts to settle. */
  text: Part;
} = {
  easing: "cubic-bezier(0.4, 0, 0.2, 1)",
  picture: {
    duration: 1000,
    keyframes: [
      { opacity: 0, transform: "scale(1.05)", filter: "blur(14px)" },
      { opacity: 1, transform: "scale(1)", filter: "blur(0px)" },
    ],
  },
  text: {
    duration: 850,
    keyframes: [{ opacity: 1 }, { opacity: 0 }],
    // Gone, until the page takes it away a moment later.
    fill: "forwards",
  },
};

/**
 * Plays one part of the handoff on the element. With reduced motion, or
 * where the browser cannot animate an element from script, nothing plays
 * and this gives null: the change simply happens.
 */
export function playHandoff(element: HTMLElement, part: Part) {
  const reduced = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  // Every browser the site supports has `animate`. jsdom does not.
  if (reduced || typeof element.animate !== "function") return null;
  const { keyframes, duration, fill } = part;
  return element.animate(keyframes, { duration, easing: HANDOFF.easing, fill });
}
