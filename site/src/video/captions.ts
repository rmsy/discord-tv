import type { CaptionTrack } from "@discord-tv/shared";
import type { HlsConfig } from "hls.js";

/**
 * Names for the four caption channels a broadcast can carry, as a TV names
 * them. hls.js would call the first "English", but the broadcast never says
 * what language a caption channel is in, and on a Spanish station the first
 * one is Spanish.
 */
export const captionTrackNames = {
  captionsTextTrack1Label: "CC1",
  captionsTextTrack1LanguageCode: "",
  captionsTextTrack2Label: "CC2",
  captionsTextTrack2LanguageCode: "",
  captionsTextTrack3Label: "CC3",
  captionsTextTrack3LanguageCode: "",
  captionsTextTrack4Label: "CC4",
  captionsTextTrack4LanguageCode: "",
} satisfies Partial<HlsConfig>;

/**
 * The one line to show for the rows of caption on screen, top row first.
 *
 * A broadcast puts up to three rows on screen. Live captions roll up: each
 * new row pushes the others up, so the bottom row is the only new text.
 * Captions made ahead of time pop on, two rows at once that read as one
 * sentence. So the line is the bottom row, with any row above it that was
 * not already on screen a moment ago.
 */
export function captionLine(rows: string[], previous: string[]): string {
  return rows
    .filter(
      (row, index) => index === rows.length - 1 || !previous.includes(row),
    )
    .join(" ");
}

export interface CaptionsOptions {
  /** The track the viewer chose. Null when captions are off. */
  wanted: string | null;
  /** True where the page cannot draw: see `setDrawnByBrowser`. */
  drawnByBrowser: boolean;
  /** The tracks, the track in use or the line changed. */
  onChange: () => void;
}

export interface Captions {
  /**
   * The caption tracks that have appeared so far. A track appears with its
   * first caption, a second or two into a channel, and never on a channel
   * without captions.
   */
  tracks(): CaptionTrack[];
  /** The track in use: the chosen one, once the stream carries it. */
  current(): string | null;
  /** The caption for the page to draw now. */
  line(): string | null;
  choose(id: string | null): void;
  /**
   * Picture in picture and a video that is full screen by itself show only
   * the video, so there the browser draws the chosen track in its own look
   * and the page gets no line.
   */
  setDrawnByBrowser(drawn: boolean): void;
  stop(): void;
}

/** hls.js names every track it adds, and the name is where the id comes from. */
const isCaptions = (track: TextTrack) =>
  (track.kind === "captions" || track.kind === "subtitles") &&
  track.label !== "";

const idOf = (track: TextTrack) => track.label.toLowerCase();

/** The rows of caption on screen, top row first. */
function rowsOf(track: TextTrack): string[] {
  const cues = Array.from(track.activeCues ?? []).filter(
    (cue): cue is VTTCue => "text" in cue,
  );
  // hls.js gives each row its own cue and puts the row number in `line`.
  const row = (cue: VTTCue) => (typeof cue.line === "number" ? cue.line : 0);
  return cues
    .sort((a, b) => row(a) - row(b))
    .map((cue) => cue.text.replace(/\s+/g, " ").trim())
    .filter((text) => text !== "");
}

/**
 * Lists the caption tracks hls.js adds to a video, keeps the chosen one on
 * and the rest off, and reads the chosen one's captions as one line.
 */
export function watchCaptions(
  video: HTMLVideoElement,
  { wanted, drawnByBrowser, onChange }: CaptionsOptions,
): Captions {
  const stopping = new AbortController();
  const { signal } = stopping;
  const watched = new WeakSet<TextTrack>();
  /** The last rows on screen, for telling new text from text that rolled up. */
  let shown: string[] = [];
  let line: string | null = null;

  const all = () => Array.from(video.textTracks).filter(isCaptions);
  const chosen = () => all().find((track) => idOf(track) === wanted);

  /**
   * The chosen track shows only where the browser draws it. Every other
   * track stays hidden, which keeps its captions loading. The browser can
   * turn a track on by itself just after it is added, so this runs again
   * whenever any track's mode changes.
   */
  function applyModes() {
    for (const track of all()) {
      const mode =
        drawnByBrowser && idOf(track) === wanted ? "showing" : "hidden";
      if (track.mode !== mode) track.mode = mode;
    }
  }

  function readLine() {
    const track = drawnByBrowser ? undefined : chosen();
    const rows = track ? rowsOf(track) : [];
    if (rows.length > 0 && rows.join("\n") === shown.join("\n")) return;
    const next = rows.length > 0 ? captionLine(rows, shown) : null;
    shown = rows;
    if (next === line) return;
    line = next;
    onChange();
  }

  function scan() {
    for (const track of all()) {
      if (watched.has(track)) continue;
      watched.add(track);
      track.addEventListener(
        "cuechange",
        () => {
          if (idOf(track) === wanted) readLine();
        },
        { signal },
      );
    }
    applyModes();
    readLine();
  }

  function tracksChanged() {
    scan();
    onChange();
  }

  scan();
  video.textTracks.addEventListener("addtrack", tracksChanged, { signal });
  video.textTracks.addEventListener("removetrack", tracksChanged, { signal });
  video.textTracks.addEventListener("change", applyModes, { signal });

  return {
    tracks: () =>
      all()
        .map((track) => ({
          id: idOf(track),
          label: track.label,
          language: track.language || null,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    current: () => (chosen() ? wanted : null),
    // The tracks go when the stream does, and the last caption with them.
    line: () => (chosen() && !drawnByBrowser ? line : null),
    choose(id) {
      if (id === wanted) return;
      wanted = id;
      shown = [];
      tracksChanged();
    },
    setDrawnByBrowser(drawn) {
      if (drawn === drawnByBrowser) return;
      drawnByBrowser = drawn;
      shown = [];
      tracksChanged();
    },
    stop: () => stopping.abort(),
  };
}
