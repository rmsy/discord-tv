import type { ChannelNumber, TuneFailure } from "@discord-tv/shared";

/** An event that carries nothing but its name. */
type Bare = Record<never, never>;

/**
 * Every event the page sends to Analytics, and what each carries. Names are
 * snake_case and stay under Analytics' 40 characters. Nothing here may carry
 * the passcode, an address, the home server's address or anything a friend
 * typed: only channel numbers and fixed words.
 */
export interface UsageEvents {
  /** A channel's picture came on: the first one, a pick, or one after "Stop". */
  channel_tuned: { channel: ChannelNumber };
  /**
   * The channel went off, or the page was hidden or closed, after its
   * picture had been seen for this long without a break, past the tuning
   * screen, on a page that was shown or in picture in picture. A channel seen again once the
   * page is shown counts again when it next goes, so the seconds of a
   * channel's events add up to the time it was watched.
   */
  channel_left: { channel: ChannelNumber; seconds: number };
  unmuted: Bare;
  captions_changed: { captions: "on" | "off" };
  audio_track_changed: Bare;
  favorite_changed: { channel: ChannelNumber; change: "added" | "removed" };
  guide_opened: Bare;
  channels_opened: Bare;
  /** Into picture in picture. */
  picture_in_picture: Bare;
  /** Into full screen. */
  full_screen: Bare;
  /**
   * "Still watching?" answered, or left until it stopped the channel.
   * Picking a channel while it is up keeps watching, as the home server
   * counts it (T6).
   */
  still_watching: { answer: "kept" | "stopped" | "unanswered" };
  channel_unavailable: { channel: ChannelNumber; reason: TuneFailure["error"] };
  offline_shown: Bare;
  private_shown: Bare;
}

export type UsageEvent = keyof UsageEvents;

/** The arguments `track` takes after the event's name: none for a bare one. */
export type UsageParams<E extends UsageEvent> =
  keyof UsageEvents[E] extends never ? [] : [UsageEvents[E]];
