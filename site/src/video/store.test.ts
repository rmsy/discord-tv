import { expect, test, vi } from "vitest";
import { createStore } from "./store";

test("listeners hear of a real change, and get a new value", () => {
  const store = createStore({ rows: ["a"], on: false });
  const listener = vi.fn();
  const before = store.get();
  const stop = store.subscribe(listener);

  store.set({ on: true });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.get()).toEqual({ rows: ["a"], on: true });
  expect(store.get()).not.toBe(before);

  stop();
  store.set({ on: false });
  expect(listener).toHaveBeenCalledTimes(1);
});

test("the same contents again change nothing, so nothing is drawn again", () => {
  const store = createStore({ rows: ["a"], on: false });
  const listener = vi.fn();
  const before = store.get();
  store.subscribe(listener);

  store.set({ rows: ["a"] });
  store.set({});
  expect(listener).not.toHaveBeenCalled();
  expect(store.get()).toBe(before);
});
