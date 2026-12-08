import { beforeEach, expect, test, vi } from "vitest";
import {
  captionRows,
  captionTextTracks,
  captionTrackId,
  describeCaptionTrack,
} from "./captions";
import { fakeVideoElements, FakeTextTrack, textTracksOf } from "./testing";

beforeEach(() => {
  vi.restoreAllMocks();
  fakeVideoElements();
});

const asTrack = (track: FakeTextTrack) => track as unknown as TextTrack;

test("the caption tracks are listed in slot order, and nothing else is", () => {
  const video = document.createElement("video");
  const tracks = textTracksOf(video);
  tracks.add(new FakeTextTrack("CC3"));
  tracks.add(new FakeTextTrack("id3", "metadata"));
  tracks.add(new FakeTextTrack("CC1"));

  expect(captionTextTracks(video).map(describeCaptionTrack)).toEqual([
    { id: "cc1", label: "CC1", language: null },
    { id: "cc3", label: "CC3", language: null },
  ]);
});

test("a slot has the same id whichever stream it is in", () => {
  expect(captionTrackId(asTrack(new FakeTextTrack("CC1")))).toBe(
    captionTrackId(asTrack(new FakeTextTrack("CC1"))),
  );
});

test("the rows on screen read from the top down, without the empty ones", () => {
  const track = new FakeTextTrack("CC1");
  track.activeCues = [
    { text: "  AND HE TAKES IT ", line: 15 },
    { text: "   ", line: 13 },
    { text: "THIRD AND LONG", line: 14 },
  ];
  expect(captionRows(asTrack(track))).toEqual([
    "THIRD AND LONG",
    "AND HE TAKES IT",
  ]);
});

test("a track with nothing on screen has no rows", () => {
  expect(captionRows(asTrack(new FakeTextTrack("CC1")))).toEqual([]);
  expect(captionRows({ activeCues: null } as TextTrack)).toEqual([]);
});
