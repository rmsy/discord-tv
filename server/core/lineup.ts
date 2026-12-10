// Which of the device's channels friends can watch, and in what order (C1, D7).
import { channelNumberSchema } from "@discord-tv/shared";
import type { DeviceLineupEntry, LineupChannel, LineupCore } from "./state";

/** The device's spellings are matched in any case, so a change hides more. */
const sameWord = (value: string | undefined, word: string): boolean =>
  value?.toLowerCase() === word.toLowerCase();

/**
 * ATSC 3.0 is left out of v1 (D26). This firmware has no flag for it, so it
 * is told by what only ATSC 3.0 carries: HEVC video or AC-4 audio. The
 * modulation says it outright, but only a lineup asked for with `?tuning`
 * has one.
 */
const isAtsc3 = (entry: DeviceLineupEntry): boolean =>
  sameWord(entry.VideoCodec, "HEVC") ||
  sameWord(entry.AudioCodec, "AC4") ||
  sameWord(entry.Modulation, "atsc3");

/** The device calls a channel it has no name for "Unknown". */
const hasRealName = (name: string): boolean =>
  name !== "" && !sameWord(name, "Unknown");

/**
 * "7.1" is [7, 1] and "5007" is [5007, 0], so channels sort as people read
 * them: 5.1, 7.1, 11.1, and 55.2 before 55.12.
 */
const numberParts = (number: string): [major: number, minor: number] => {
  const [major, minor = "0"] = number.split(".");
  return [Number(major), Number(minor)];
};

const byNumber = (a: LineupChannel, b: LineupChannel): number => {
  const [aMajor, aMinor] = numberParts(a.number);
  const [bMajor, bMinor] = numberParts(b.number);
  // The text settles "7" against "7.0", so the order never follows the
  // device's.
  return (
    aMajor - bMajor ||
    aMinor - bMinor ||
    Number(a.number > b.number) - Number(a.number < b.number)
  );
};

/**
 * A channel is hidden when it is protected, when it is ATSC 3.0, or when it
 * has no real name. Any other codec is kept: regular channels are MPEG-2 or
 * H.264 today, and the rule names neither. One whose number is not a channel
 * number is hidden too: nothing in the contract could ask for it, and the
 * sort could not place it.
 */
export const filterLineup: LineupCore["filterLineup"] = (lineup) =>
  lineup
    .flatMap((entry): LineupChannel[] => {
      const name = entry.GuideName.trim();
      const hidden =
        Boolean(entry.DRM) ||
        isAtsc3(entry) ||
        !hasRealName(name) ||
        !channelNumberSchema.safeParse(entry.GuideNumber).success;
      if (hidden) return [];
      return [
        {
          number: entry.GuideNumber,
          name,
          // The device has no logos: `/channels` takes each from the guide.
          logo: null,
          videoCodec: entry.VideoCodec || null,
          hd: Boolean(entry.HD),
        },
      ];
    })
    .sort(byNumber);
