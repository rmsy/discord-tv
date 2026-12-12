import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCaptionLayer } from "./useCaptionLayer";

/** The observers made, each with what it watches. */
let observers: { observed: Element[]; changed: () => void }[] = [];

class FakeResizeObserver {
  observed: Element[] = [];
  changed: () => void;
  constructor(callback: () => void) {
    this.changed = callback;
    observers.push(this);
  }
  observe(element: Element) {
    this.observed.push(element);
  }
  disconnect() {
    observers = observers.filter((observer) => observer !== this);
  }
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
  observers = [];
  vi.unstubAllGlobals();
});

/** An element whose box runs from `top` to `bottom` down the window. */
function box(top: number, bottom: number) {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
  return element;
}

/** The layer fills an 800px window, and the block starts 210px up from it. */
function placed() {
  const hook = renderHook(() => useCaptionLayer());
  const layer = box(0, 800);
  act(() => {
    hook.result.current.placeLayer(layer);
    hook.result.current.placeBottom(box(590, 760));
  });
  const changed = () => act(() => observers.forEach((o) => o.changed()));
  changed();
  return { hook, layer, changed };
}

const lift = (style: object | undefined) =>
  (style as Record<string, string> | undefined)?.["--caption-lift"];

it("gives the layer to draw the captions in", () => {
  const { hook, layer } = placed();
  expect(hook.result.current.layer).toBe(layer);
});

it("lifts the captions clear of the bottom block while it shows", () => {
  const { hook } = placed();
  expect(lift(hook.result.current.style)).toBe("calc(210px + var(--space-16))");
});

it("watches both the layer and the block", () => {
  placed();
  expect(observers).toHaveLength(1);
  expect(observers[0]?.observed).toHaveLength(2);
});

it("measures again when either changes size", () => {
  const { hook, changed } = placed();
  act(() => hook.result.current.placeBottom(box(500, 760)));
  changed();
  expect(lift(hook.result.current.style)).toBe("calc(300px + var(--space-16))");
});

it("lets them down again when the block goes out of sight", () => {
  const { hook } = placed();
  act(() => hook.result.current.placeBottom(null));
  expect(hook.result.current.style).toBeUndefined();
  expect(observers).toHaveLength(0);
});

it("does not place a block given again by its old measure", () => {
  const { hook } = placed();
  act(() => hook.result.current.placeBottom(box(650, 760)));
  // Not measured yet: the new block is lower than the old one.
  expect(hook.result.current.style).toBeUndefined();
});

it("leaves them down where the block is not over the layer", () => {
  const { hook, changed } = placed();
  act(() => hook.result.current.placeBottom(box(900, 1000)));
  changed();
  expect(hook.result.current.style).toBeUndefined();
});

it("leaves them down where the browser cannot measure", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const { hook } = placed();
  expect(hook.result.current.style).toBeUndefined();
});
