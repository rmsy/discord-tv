// The playlist pages load for a channel: the picture, and every audio track
// with the label the menu shows (P4, D30). ffmpeg's own master playlist
// names the tracks "audio_1", "audio_2" and cannot mark one as descriptive
// (docs/findings/audio.md), so the supervisor writes this one beside it.
import { AUDIO_GROUP, audioPlaylist, VIDEO_PLAYLIST } from "../core";
import type { AudioTrack } from "./program-map";

/** An audio track as the playlist lists it. */
export interface LabelledTrack {
  /** What the audio menu shows. No two tracks of a channel share one. */
  name: string;
  /** A language tag such as "en". Null for a track with no one language. */
  language: string | null;
  descriptive: boolean;
}

const languageNames = new Intl.DisplayNames(["en"], {
  type: "language",
  fallback: "none",
});

/**
 * Codes that say a track has no one language. Node has a name for some of
 * them ("Multiple languages"), which is not a language to show.
 */
const NO_LANGUAGE = new Set(["mul", "und", "zxx", "mis"]);

/**
 * A broadcast code as a language tag and its English name: "spa" is "es",
 * "Spanish". Null for no language, several, or a code Node cannot name.
 */
function languageOf(code: string | null): { tag: string; name: string } | null {
  const asked = code?.trim().toLowerCase() ?? "";
  if (!/^[a-z]{2,3}$/.test(asked) || NO_LANGUAGE.has(asked)) return null;
  const name = languageNames.of(asked);
  return name ? { tag: new Intl.Locale(asked).language, name } : null;
}

/**
 * Each track's label by D30, the same rules for every channel:
 *
 * - a track is named for its language: "English", "Spanish";
 * - with no language, or one tagged as several, it is "Audio";
 * - a descriptive track is "Descriptive audio", and names its language only
 *   when that is not English: "Descriptive audio (Spanish)";
 * - a label that repeats is numbered from its second use: "English 2".
 */
export function labelTracks(tracks: readonly AudioTrack[]): LabelledTrack[] {
  const used = new Map<string, number>();
  return tracks.map(({ language: code, descriptive }) => {
    const language = languageOf(code);
    let label = language?.name ?? "Audio";
    if (descriptive) {
      label =
        language && language.tag !== "en"
          ? `Descriptive audio (${language.name})`
          : "Descriptive audio";
    }
    const uses = (used.get(label) ?? 0) + 1;
    used.set(label, uses);
    return {
      name: uses === 1 ? label : `${label} ${uses}`,
      language: language?.tag ?? null,
      descriptive,
    };
  });
}

const STREAM_LINE = "#EXT-X-STREAM-INF:";

/**
 * The line of ffmpeg's master playlist that describes the picture. It has
 * the size, bit rate and codecs of this run, which differ from channel to
 * channel, and names `AUDIO_GROUP` as its sound.
 */
function pictureLine(ffmpegMaster: string): string | null {
  const lines = ffmpegMaster.split(/\r?\n/).map((line) => line.trim());
  const at = lines.findIndex(
    (line, index) =>
      line.startsWith(STREAM_LINE) && lines[index + 1] === VIDEO_PLAYLIST,
  );
  return lines[at] ?? null;
}

/** A value between quotes, which cannot itself hold one or a line break. */
const quoted = (value: string): string => `"${value.replace(/["\r\n]/g, "")}"`;

/** The first track plays unless the viewer picks another. */
function trackLine(track: LabelledTrack, index: number): string {
  const attributes = [
    "TYPE=AUDIO",
    `GROUP-ID=${quoted(AUDIO_GROUP)}`,
    `NAME=${quoted(track.name)}`,
    // Left out for a track with no language, so the player reports none.
    ...(track.language ? [`LANGUAGE=${quoted(track.language)}`] : []),
    `DEFAULT=${index === 0 ? "YES" : "NO"}`,
    "AUTOSELECT=YES",
    ...(track.descriptive
      ? ['CHARACTERISTICS="public.accessibility.describes-video"']
      : []),
    // ffmpeg mixes every track down to stereo.
    'CHANNELS="2"',
    `URI=${quoted(audioPlaylist(index))}`,
  ];
  return `#EXT-X-MEDIA:${attributes.join(",")}`;
}

/**
 * The text of `ENTRY_PLAYLIST`, in the form ticket 3 played in hls.js and in
 * Safari's own player. It does not change while the channel is on.
 *
 * @param ffmpegMaster The text of ffmpeg's own master playlist
 *   (`FFMPEG_MASTER_PLAYLIST`), for the line that describes the picture.
 * @returns Null when that line is not there.
 */
export function masterPlaylist(
  tracks: readonly LabelledTrack[],
  ffmpegMaster: string,
): string | null {
  const picture = pictureLine(ffmpegMaster);
  if (picture === null) return null;
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    ...tracks.map(trackLine),
    picture,
    VIDEO_PLAYLIST,
    "",
  ].join("\n");
}
