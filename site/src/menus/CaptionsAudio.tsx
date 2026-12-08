// Stub left by ticket 9. Ticket 22 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { StreamTracks } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";

export interface CaptionsAudioProps {
  open: boolean;
  /** What the picture carries. There may be no caption tracks. */
  tracks: StreamTracks;
  /** The caption track in use. Null when captions are off. */
  captionTrack: string | null;
  audioTrack: string;
  actions: Pick<PlayerActions, "setCaptionTrack" | "setAudioTrack" | "close">;
}

/** The menu that turns captions on or off and picks an audio track. */
export function CaptionsAudio({ open, tracks }: CaptionsAudioProps) {
  if (!open) return null;
  return (
    <p data-stub>
      Captions and audio menu (ticket 22): {tracks.captions.length} caption
      tracks, {tracks.audio.length} audio tracks
    </p>
  );
}
