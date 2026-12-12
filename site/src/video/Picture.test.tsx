import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { CaptionLayer } from "./captionLayer";
import type { CaptionsOnScreen, VideoEngine } from "./engine";
import { Picture } from "./Picture";
import { createStore } from "./store";

/** As much of an engine as the picture reads. */
function fakeEngine() {
  const captions = createStore<CaptionsOnScreen>({ rows: [] });
  const video = document.createElement("video");
  const engine = { video, captions } as unknown as VideoEngine;
  return { engine, video, captions };
}

test("it puts the engine's own video element on the page", () => {
  const { engine, video } = fakeEngine();
  const { container } = render(<Picture engine={engine} />);
  expect(container.querySelector("video")).toBe(video);
});

test("with no caption on screen it draws no box", () => {
  const { engine } = fakeEngine();
  const { container } = render(<Picture engine={engine} />);
  expect(container.querySelector("p")).toBeNull();
});

test("it draws the caption rows as they change, each on its own line", () => {
  const { engine, captions } = fakeEngine();
  const { container, rerender } = render(<Picture engine={engine} />);

  captions.set({ rows: ["THIRD AND LONG", "AND HE TAKES IT"] });
  rerender(<Picture engine={engine} />);
  const box = screen.getByText("THIRD AND LONG").parentElement;
  expect(box?.tagName).toBe("P");
  expect(Array.from(box?.children ?? [], (row) => row.textContent)).toEqual([
    "THIRD AND LONG",
    "AND HE TAKES IT",
  ]);

  captions.set({ rows: [] });
  rerender(<Picture engine={engine} />);
  expect(container.querySelector("p")).toBeNull();
});

test("drawn somewhere else on the page, it moves the same video element there", () => {
  const { engine, video } = fakeEngine();
  // As a change of layout does: the picture leaves one place in the page and
  // appears in another.
  const { container, rerender } = render(
    <section>
      <Picture engine={engine} />
    </section>,
  );
  rerender(
    <article>
      <Picture engine={engine} />
    </article>,
  );
  expect(container.querySelectorAll("video")).toHaveLength(1);
  expect(container.querySelector("article video")).toBe(video);
});

test("given a layer of the screen's own, it draws the captions there", () => {
  const { engine, captions } = fakeEngine();
  captions.set({ rows: ["AND HE TAKES IT"] });
  const layer = document.createElement("div");
  const { container } = render(
    <CaptionLayer value={layer}>
      <Picture engine={engine} />
    </CaptionLayer>,
  );
  expect(container.querySelector("p")).toBeNull();
  expect(layer.querySelector("p")).toHaveTextContent("AND HE TAKES IT");
});
