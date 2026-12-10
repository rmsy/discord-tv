import type { ChannelLogo } from "@discord-tv/shared";

/** Colours a light logo might come in, all well over 3:1 against black. */
const COLOURS = ["#e8e8e8", "#f2b632", "#4fb3ff", "#ff6b5a", "#7ed957"];
/** Under 3:1 against black, as a `dark` logo is (D33). */
const DARK = "#26304f";

/**
 * A stand-in for a channel's logo, since the gallery has no home server and
 * the repository holds no real one: the logo's id in a colour of its own, on
 * a clear 360 by 270 picture, the shape of every logo the guide gives. A
 * dark logo is drawn dark, so the page's turning it white shows.
 */
export function standInLogo({ id, dark }: ChannelLogo): string {
  const colour = dark
    ? DARK
    : COLOURS[
        [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) %
          COLOURS.length
      ];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 270">` +
    `<rect x="20" y="70" width="320" height="130" rx="65" fill="none" stroke="${colour}" stroke-width="14"/>` +
    `<text x="180" y="158" fill="${colour}" font-family="sans-serif" font-size="64" font-weight="800" text-anchor="middle">${id.toUpperCase().slice(0, 6)}</text>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
