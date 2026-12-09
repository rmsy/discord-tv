// What jsdom leaves out of a video element, for this folder's tests: text
// tracks, and a `play` and `pause` that answer.
import { ErrorDetails, type ErrorData, type ErrorTypes } from "hls.js";
import { vi } from "vitest";

/** A caption on screen: the parts of a `VTTCue` the engine reads. */
export interface FakeCue {
  text: string;
  line: number | "auto";
}

export class FakeTextTrack extends EventTarget {
  mode: TextTrackMode = "hidden";
  language = "";
  activeCues: FakeCue[] = [];

  constructor(
    readonly label: string,
    readonly kind: TextTrackKind = "captions",
  ) {
    super();
  }

  /** Puts these captions on screen, as the video reaching them does. */
  show(...cues: FakeCue[]): void {
    this.activeCues = cues;
    this.dispatchEvent(new Event("cuechange"));
  }
}

export class FakeTextTrackList extends EventTarget {
  private tracks: FakeTextTrack[] = [];

  get length(): number {
    return this.tracks.length;
  }

  [Symbol.iterator](): Iterator<FakeTextTrack> {
    return this.tracks[Symbol.iterator]();
  }

  /** As hls.js adds a caption track when its first words arrive. */
  add(track: FakeTextTrack): FakeTextTrack {
    this.tracks.push(track);
    this.tell("addtrack", track);
    return track;
  }

  remove(track: FakeTextTrack): void {
    this.tracks = this.tracks.filter((other) => other !== track);
    this.tell("removetrack", track);
  }

  /** As the browser, or a script, changing a track's mode. */
  setMode(track: FakeTextTrack, mode: TextTrackMode): void {
    track.mode = mode;
    this.dispatchEvent(new Event("change"));
  }

  private tell(type: string, track: FakeTextTrack): void {
    this.dispatchEvent(Object.assign(new Event(type), { track }));
  }
}

const lists = new WeakMap<HTMLMediaElement, FakeTextTrackList>();

/** The text tracks of a video made while `fakeVideoElements` is in force. */
export function textTracksOf(video: HTMLMediaElement): FakeTextTrackList {
  let list = lists.get(video);
  if (!list) lists.set(video, (list = new FakeTextTrackList()));
  return list;
}

/**
 * Gives every video element text tracks, a `play` that answers and a `pause`
 * that jsdom does not complain of. Neither changes `paused`. Call it in
 * `beforeEach`; `vi.restoreAllMocks()` undoes it.
 *
 * @returns `play`, to make it refuse or to see that it was called, and
 *   `pause`, to see that it was called.
 */
export function fakeVideoElements() {
  vi.spyOn(HTMLMediaElement.prototype, "textTracks", "get").mockImplementation(
    function (this: HTMLMediaElement) {
      return textTracksOf(this) as unknown as TextTrackList;
    },
  );
  return {
    play: vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(() => Promise.resolve()),
    pause: vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined),
  };
}

/** An error as hls.js reports one, with `status` the server's answer if it gave one. */
export function hlsError(
  type: ErrorTypes,
  {
    fatal = true,
    status,
    details = ErrorDetails.FRAG_LOAD_ERROR,
  }: { fatal?: boolean; status?: number; details?: ErrorDetails } = {},
): ErrorData {
  return {
    type,
    details,
    fatal,
    error: new Error("test"),
    response: status === undefined ? undefined : { url: "", code: status },
  };
}
