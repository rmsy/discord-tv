/**
 * Whether the page can set the volume of a video. An iPhone keeps it to the
 * buttons on its side, and so did an iPad before iPadOS 26: there setting
 * `volume` changes nothing. Safari marks such a video `:volume-locked`
 * (Safari 26 release notes, 141555604). A browser that does not know the
 * selector lets the page set the volume.
 *
 * Every video element of a browser answers alike, so a new one is asked.
 */
export function canSetVolume(): boolean {
  try {
    return !document.createElement("video").matches(":volume-locked");
  } catch {
    return true;
  }
}
