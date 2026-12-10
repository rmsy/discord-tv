import type { Channel, ChannelLogo, ChannelNumber } from "@discord-tv/shared";
import { createContext } from "react";

/** A channel's logo, ready for an `<img>`. */
export interface LogoImage {
  /** The address of the image. */
  src: string;
  /** Under 3:1 against black, so it is drawn white (D33). */
  dark: boolean;
}

/** Each channel's logo, by its number. Null for a channel with none. */
export type LogoFinder = (channel: ChannelNumber) => LogoImage | null;

/**
 * Where `Logo` finds each channel's image. The live pages give it addresses
 * on the home server, and the scene gallery stand-in pictures. Left out,
 * every channel shows its name in its logo's place.
 */
export const Logos = createContext<LogoFinder>(() => null);

/**
 * Every channel's logo, from the channels' `logo` and a way to write the
 * address of one. A channel that leaves `logo` out has none.
 */
export function findLogos(
  channels: readonly Pick<Channel, "number" | "logo">[],
  address: (logo: ChannelLogo) => string,
): LogoFinder {
  const images = new Map<ChannelNumber, LogoImage>();
  for (const { number, logo } of channels) {
    if (logo) images.set(number, { src: address(logo), dark: logo.dark });
  }
  return (channel) => images.get(channel) ?? null;
}
