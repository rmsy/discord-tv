import { describe, expect, test } from "vitest";
import { labelTracks, masterPlaylist } from "./master-playlist";
import type { AudioTrack } from "./program-map";

const track = (language: string | null, descriptive = false): AudioTrack => ({
  language,
  descriptive,
});

/** Each track as the menu and the player will have it: its label, its tag. */
const labels = (...tracks: AudioTrack[]): [string, string | null][] =>
  labelTracks(tracks).map(({ name, language }) => [name, language]);

describe("the labels, by D30", () => {
  test("a track is named for its language", () => {
    expect(labels(track("eng"), track("spa"))).toEqual([
      ["English", "en"],
      ["Spanish", "es"],
    ]);
  });

  test("two tracks in one language are numbered, as on 2.1", () => {
    expect(labels(track("eng"), track("eng"), track("eng"))).toEqual([
      ["English", "en"],
      ["English 2", "en"],
      ["English 3", "en"],
    ]);
  });

  test("a track with no language, or tagged as several, is Audio, as on 23.1", () => {
    expect(labels(track("spa"), track("mul"))).toEqual([
      ["Spanish", "es"],
      ["Audio", null],
    ]);
    expect(labels(track(null))).toEqual([["Audio", null]]);
  });

  test.each(["und", "zxx", "mis", "qaa", "xx", "e1", "", "   ", "english"])(
    "%j is no language to show",
    (code) => {
      expect(labels(track(code))).toEqual([["Audio", null]]);
    },
  );

  test("a descriptive track names its language only when that is not English", () => {
    // 13.1, then 8.8 and 33.1.
    expect(labels(track("eng"), track("spa"), track("eng", true))).toEqual([
      ["English", "en"],
      ["Spanish", "es"],
      ["Descriptive audio", "en"],
    ]);
    expect(labels(track("eng"), track("spa", true))).toEqual([
      ["English", "en"],
      ["Descriptive audio (Spanish)", "es"],
    ]);
    expect(labels(track(null, true))).toEqual([["Descriptive audio", null]]);
  });

  test("any other label that repeats is numbered the same way", () => {
    expect(
      labels(
        track(null),
        track("mul"),
        track("eng", true),
        track("eng", true),
        track("spa", true),
        track("spa", true),
      ),
    ).toEqual([
      ["Audio", null],
      ["Audio 2", null],
      ["Descriptive audio", "en"],
      ["Descriptive audio 2", "en"],
      ["Descriptive audio (Spanish)", "es"],
      ["Descriptive audio (Spanish) 2", "es"],
    ]);
  });

  test("no table of languages: any code Node can name, however it is written", () => {
    expect(
      labels(
        track("fra"),
        track("fre"),
        track("VIE"),
        track(" kor"),
        track("en"),
      ),
    ).toEqual([
      ["French", "fr"],
      ["French 2", "fr"],
      ["Vietnamese", "vi"],
      ["Korean", "ko"],
      ["English", "en"],
    ]);
  });

  test("whether a track is descriptive is kept", () => {
    expect(
      labelTracks([track("eng"), track("eng", true)]).map(
        ({ descriptive }) => descriptive,
      ),
    ).toEqual([false, true]);
  });
});

/** What ffmpeg 8.0.1 wrote for 13.1 (docs/findings/audio.md). */
const FFMPEG_MASTER = [
  "#EXTM3U",
  "#EXT-X-VERSION:6",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_1",DEFAULT=YES,CHANNELS="2",URI="1/index.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_2",DEFAULT=NO,CHANNELS="2",URI="2/index.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="audio_3",DEFAULT=NO,CHANNELS="2",URI="3/index.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=8976000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="group_aud"',
  "0/index.m3u8",
  "",
  "",
].join("\n");

describe("the master playlist pages load", () => {
  test("names every track, marks the descriptive one, and takes the picture's line from ffmpeg", () => {
    const tracks = labelTracks([
      track("eng"),
      track("spa"),
      track("eng", true),
    ]);
    expect(masterPlaylist(tracks, FFMPEG_MASTER)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="1/index.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="Spanish",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="2/index.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="Descriptive audio",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,CHARACTERISTICS="public.accessibility.describes-video",CHANNELS="2",URI="3/index.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=8976000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="group_aud"',
        "0/index.m3u8",
        "",
      ].join("\n"),
    );
  });

  test("a track with no language is given none, so the player reports none", () => {
    const [line] = masterPlaylist(labelTracks([track("mul")]), FFMPEG_MASTER)!
      .split("\n")
      .filter((text) => text.startsWith("#EXT-X-MEDIA:"));
    expect(line).toBe(
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="1/index.m3u8"',
    );
  });

  test("the picture's line is found among lines for other streams, and with Windows line ends", () => {
    const busy = FFMPEG_MASTER.replace(
      "#EXT-X-STREAM-INF:",
      '#EXT-X-STREAM-INF:BANDWIDTH=176000,CODECS="mp4a.40.2"\n1/index.m3u8\n#EXT-X-STREAM-INF:',
    ).replaceAll("\n", "\r\n");
    expect(masterPlaylist([], busy)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        '#EXT-X-STREAM-INF:BANDWIDTH=8976000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="group_aud"',
        "0/index.m3u8",
        "",
      ].join("\n"),
    );
  });

  test("without a line for the picture there is no playlist", () => {
    const tracks = labelTracks([track("eng")]);
    expect(masterPlaylist(tracks, "")).toBeNull();
    expect(masterPlaylist(tracks, "#EXTM3U\n#EXT-X-VERSION:6\n")).toBeNull();
    // A line for some other stream is not the picture's.
    expect(
      masterPlaylist(
        tracks,
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=176000,CODECS="mp4a.40.2"\n1/index.m3u8\n',
      ),
    ).toBeNull();
  });
});
