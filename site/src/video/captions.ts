// Captions arrive inside the picture, and hls.js turns them into text tracks
// on the video element as their first words arrive
// (docs/findings/captions.md). The broadcast does not say what language a
// caption track is in, only which of its four slots it uses, so a track is
// called what a television calls it.
import type { CaptionTrack } from "@discord-tv/shared";
import type { HlsConfig } from "hls.js";

/** The names hls.js gives the four caption slots, in its own order. */
export const CAPTION_LABELS = {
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
 * A caption track's id. A slot has the same id on every channel, so a
 * viewer's choice can outlast a change of channel.
 */
export const captionTrackId = (track: TextTrack): string =>
  track.label.toLowerCase();

/** The caption tracks among a video's text tracks, in slot order. */
export function captionTextTracks(video: HTMLVideoElement): TextTrack[] {
  return Array.from(video.textTracks)
    .filter((track) => track.kind === "captions")
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const describeCaptionTrack = (track: TextTrack): CaptionTrack => ({
  id: captionTrackId(track),
  label: track.label,
  // The broadcast does not say.
  language: null,
});

/**
 * The rows of caption text on screen now, from the top down. Live captions
 * roll up: as many as four rows show at once, each a cue of its own.
 */
export function captionRows(track: TextTrack): string[] {
  const cues = Array.from(track.activeCues ?? []) as Partial<VTTCue>[];
  return cues
    .map((cue) => ({
      text: (cue.text ?? "").trim(),
      row: typeof cue.line === "number" ? cue.line : Infinity,
    }))
    .filter(({ text }) => text !== "")
    .sort((a, b) => a.row - b.row)
    .map(({ text }) => text);
}
