import { watchResponses } from "@discord-tv/shared/fixtures";
import { act, render, screen } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { VideoEngine } from "./engine";
import type { VideoError } from "./errors";
import { FakeHls, fakeVideoElements, FakeTextTracks, row } from "./testing";
import { useVideoEngine } from "./useVideoEngine";

vi.mock("hls.js", async (importOriginal) =>
  (await import("./testing")).mockHls(importOriginal),
);

const source = watchResponses.joined;

let tracksOf: (video: object) => FakeTextTracks;
let engine: VideoEngine;
let errors: VideoError[];

beforeEach(() => {
  FakeHls.reset();
  tracksOf = fakeVideoElements();
  errors = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

function Page({ shown = true }: { shown?: boolean }) {
  const used = useVideoEngine({
    homeServerUrl: "https://tv-home.example",
    passcode: "sesame",
    onError: (error) => errors.push(error),
  });
  useEffect(() => {
    engine = used.engine;
  }, [used.engine]);
  return (
    <>
      <output>{used.state.playback}</output>
      {shown && used.picture}
    </>
  );
}

const video = () => {
  const found = document.querySelector("video");
  if (!found) throw new Error("No video on the page");
  return found;
};

test("puts a muted video on the page and plays into it", () => {
  render(<Page />, { wrapper: StrictMode });
  expect(video().muted).toBe(true);
  expect(screen.getByRole("status")).toHaveTextContent("idle");

  act(() => engine.load(source));

  expect(FakeHls.latest.attachMedia).toHaveBeenCalledWith(video());
  expect(screen.getByRole("status")).toHaveTextContent("loading");
});

test("draws the caption as one line over the picture", () => {
  render(<Page />, { wrapper: StrictMode });
  act(() => {
    engine.load(source);
    engine.setCaptionTrack("cc1");
  });
  expect(document.querySelector("p")).toBeNull();

  act(() =>
    tracksOf(video())
      .add("CC1")
      .show(row(14, "and he takes it"), row(15, "all the way to the forty")),
  );
  expect(
    screen.getByText("and he takes it all the way to the forty"),
  ).toBeInTheDocument();

  act(() => engine.setCaptionTrack(null));
  expect(document.querySelector("p")).toBeNull();
});

test("passes on the engine's errors", () => {
  render(<Page />, { wrapper: StrictMode });
  act(() => engine.load(source));

  act(() =>
    FakeHls.latest.fail({ fatal: false, response: { url: "", code: 401 } }),
  );

  expect(errors).toEqual([{ kind: "private" }]);
  expect(screen.getByRole("status")).toHaveTextContent("idle");
});

test("carries on when the picture is taken off the page and put back", () => {
  const { rerender } = render(<Page />, { wrapper: StrictMode });
  act(() => engine.load(source));
  const first = FakeHls.latest;

  rerender(<Page shown={false} />);
  expect(first.destroy).toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent("idle");

  rerender(<Page />);
  expect(FakeHls.latest).not.toBe(first);
  expect(FakeHls.latest.attachMedia).toHaveBeenCalledWith(video());
  expect(screen.getByRole("status")).toHaveTextContent("loading");
});

test("lets go of the video when the page goes", () => {
  const { unmount } = render(<Page />, { wrapper: StrictMode });
  act(() => engine.load(source));
  const playing = FakeHls.latest;

  unmount();

  expect(playing.destroy).toHaveBeenCalled();
  expect(engine.getState().playback).toBe("idle");
});
