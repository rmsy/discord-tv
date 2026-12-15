// A video element and an hls.js that this folder's tests drive by hand.
// Nothing else imports it.
import type { ErrorData, HlsConfig } from "hls.js";
import { vi } from "vitest";

/** One row of caption, as hls.js hands it to a text track. */
export function row(line: number, text: string) {
  return { line, text };
}

/** A caption track as hls.js adds one, with cues a test sets. */
export class FakeTextTrack extends EventTarget {
  readonly kind = "captions";
  readonly language = "";
  mode: TextTrackMode = "hidden";
  activeCues: { line: number; text: string }[] = [];

  constructor(readonly label: string) {
    super();
  }

  /** Puts these rows on screen, as the picture reaching a caption does. */
  show(...rows: { line: number; text: string }[]) {
    this.activeCues = rows;
    this.dispatchEvent(new Event("cuechange"));
  }
}

/** A video's text tracks. jsdom has none. */
export class FakeTextTracks extends EventTarget {
  private tracks: FakeTextTrack[] = [];

  [Symbol.iterator]() {
    return this.tracks[Symbol.iterator]();
  }

  /** A track appears, as it does with a stream's first caption. */
  add(label: string): FakeTextTrack {
    const track = new FakeTextTrack(label);
    this.tracks.push(track);
    this.dispatchEvent(new Event("addtrack"));
    return track;
  }

  /** Every track goes, as when hls.js lets go of the video. */
  clear() {
    this.tracks = [];
    this.dispatchEvent(new Event("removetrack"));
  }

  /** The browser turns a track on by itself, as Chrome does to a second one. */
  browserShows(track: FakeTextTrack) {
    track.mode = "showing";
    this.dispatchEvent(new Event("change"));
  }
}

export interface FakeVideo {
  video: HTMLVideoElement;
  textTracks: FakeTextTracks;
  play: ReturnType<typeof vi.fn<() => Promise<void>>>;
}

/**
 * A video element with the parts jsdom lacks: text tracks, a `play` that a
 * test can refuse, and ten minutes of picture loaded.
 */
export function fakeVideo(): FakeVideo {
  const video = document.createElement("video");
  const textTracks = new FakeTextTracks();
  const play = vi.fn(() => Promise.resolve());
  Object.defineProperties(video, {
    textTracks: { value: textTracks },
    play: { value: play },
    buffered: { value: { length: 1, start: () => 0, end: () => 600 } },
  });
  return { video, textTracks, play };
}

/**
 * Gives every video element React renders the same missing parts. Returns the
 * text tracks of one of them.
 */
export function fakeVideoElements() {
  const tracks = new WeakMap<object, FakeTextTracks>();
  const tracksOf = (video: object) => {
    const made = tracks.get(video) ?? new FakeTextTracks();
    tracks.set(video, made);
    return made;
  };
  vi.spyOn(HTMLMediaElement.prototype, "textTracks", "get").mockImplementation(
    function (this: HTMLMediaElement) {
      return tracksOf(this) as unknown as TextTrackList;
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  return tracksOf;
}

/** Fires a media event on a video, as the browser does. */
export function fire(video: HTMLVideoElement, event: string) {
  video.dispatchEvent(new Event(event));
}

type Handler = (event: string, data: unknown) => void;

/** The parts of hls.js the engine uses. `vi.mock("hls.js")` puts it in place. */
export class FakeHls {
  /** Every player made since the last `reset`, oldest first. */
  static made: FakeHls[] = [];
  static supported = true;
  static reset() {
    FakeHls.made = [];
    FakeHls.supported = true;
  }
  static isSupported() {
    return FakeHls.supported;
  }
  /** The newest player. */
  static get latest(): FakeHls {
    const latest = FakeHls.made.at(-1);
    if (!latest) throw new Error("No player has been made");
    return latest;
  }

  private handlers = new Map<string, Handler[]>();
  levels: object[] = [];
  audioTracks: { name: string; lang?: string }[] = [];
  audioTrack = -1;
  /**
   * How far behind this browser's clock the moment on screen is, by the
   * playlist's timestamps. Null until hls.js can tell.
   */
  behindMs: number | null = null;
  /** Where hls.js will start, as seconds before the end of the playlist. */
  targetLatency: number | null = null;
  /** The playlist as last read: ten 2 second segments ending at 120. */
  latestLevelDetails = {
    edge: 120,
    totalduration: 20,
    targetduration: 2,
  };
  loadSource = vi.fn<(url: string) => void>();
  attachMedia = vi.fn<(video: HTMLVideoElement) => void>();
  recoverMediaError = vi.fn();
  destroy = vi.fn();

  constructor(readonly config: Partial<HlsConfig>) {
    FakeHls.made.push(this);
  }

  get playingDate(): Date | null {
    return this.behindMs === null ? null : new Date(Date.now() - this.behindMs);
  }

  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }

  /** hls.js fires an event. */
  fire(event: string, data?: unknown) {
    for (const handler of this.handlers.get(event) ?? []) handler(event, data);
  }

  /** hls.js has read the playlist and found these audio tracks. */
  parsed(...audioTracks: { name: string; lang?: string }[]) {
    this.levels = [{}];
    this.audioTracks = audioTracks;
    this.audioTrack = audioTracks.length > 0 ? 0 : -1;
    this.fire("hlsManifestParsed");
  }

  /**
   * hls.js has read the live playlist, `ageMs` ago. Its last segment ends
   * at `endsAt` by the timestamps in it.
   */
  levelUpdated(endsAt: number | null, ageMs = 0, live = true) {
    this.fire("hlsLevelUpdated", {
      details: {
        ...this.latestLevelDetails,
        live,
        age: ageMs / 1000,
        fragments: [{ endProgramDateTime: endsAt }],
      },
    });
  }

  /** hls.js reports an error. */
  fail(error: Partial<ErrorData>) {
    this.fire("hlsError", error);
  }

  /** The address a request really goes to, after `xhrSetup` has seen it. */
  opened(url: string): string {
    const open = vi.fn<(method: string, url: string, async: boolean) => void>();
    const xhr = { open } as unknown as XMLHttpRequest;
    void this.config.xhrSetup?.(xhr, url, {} as never);
    return open.mock.calls[0]?.[1] ?? url;
  }
}

/**
 * What a test puts in place of hls.js: the real module with `FakeHls` as the
 * player. Use it as `vi.mock("hls.js", mockHls)`.
 */
export async function mockHls(
  importOriginal: () => Promise<typeof import("hls.js")>,
) {
  const actual = await importOriginal();
  return {
    ...actual,
    default: Object.assign(FakeHls, {
      Events: actual.Events,
      ErrorTypes: actual.ErrorTypes,
      DefaultConfig: actual.default.DefaultConfig,
    }),
  };
}
