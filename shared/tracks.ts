import { z } from "zod";

const trackShape = {
  /** Unique among the stream's tracks of its kind. */
  id: z.string().min(1),
  /** What the menu shows, such as "English" or "Descriptive audio". */
  label: z.string().min(1),
  /** A language tag such as "en", when the stream names one. */
  language: z.string().min(1).nullable(),
};

export const captionTrackSchema = z.object(trackShape);
export type CaptionTrack = z.infer<typeof captionTrackSchema>;

export const audioTrackSchema = z.object(trackShape);
export type AudioTrack = z.infer<typeof audioTrackSchema>;

/**
 * The caption and audio tracks a stream carries, read from the stream by the
 * player. A channel without captions has none, and every stream has at least
 * one audio track.
 */
export const streamTracksSchema = z.object({
  captions: z.array(captionTrackSchema),
  audio: z.array(audioTrackSchema).min(1),
});
export type StreamTracks = z.infer<typeof streamTracksSchema>;
