import {
  joinableWhenBusy,
  pushedEvents,
  viewers,
  viewersWhenBusy,
} from "@discord-tv/shared/fixtures";
import { pushedEventSchema } from "@discord-tv/shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openEventStream } from "./events";
import { FakeEventSource } from "./testing";

function open() {
  const handlers = {
    onViewers: vi.fn(),
    onAvailability: vi.fn(),
    onConnection: vi.fn(),
  };
  const stream = openEventStream(
    "https://home.example/events",
    handlers,
    FakeEventSource,
  );
  return { ...handlers, stream };
}

const latest = () => FakeEventSource.latest;
const opened = () => FakeEventSource.opened;

beforeEach(() => {
  FakeEventSource.reset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("a snapshot delivers viewer counts and availability", () => {
  const { onViewers, onAvailability } = open();

  latest().opens();
  latest().sends(pushedEvents.snapshot);

  expect(opened().map((stream) => stream.url)).toEqual([
    "https://home.example/events",
  ]);
  expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewers);
  expect(onAvailability).toHaveBeenCalledExactlyOnceWith({ anyChannel: true });
});

test("a viewers event delivers only viewer counts", () => {
  const { onViewers, onAvailability } = open();

  latest().sends(pushedEvents.viewers);

  expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewersWhenBusy);
  expect(onAvailability).not.toHaveBeenCalled();
});

test("an availability event delivers only availability", () => {
  const { onViewers, onAvailability } = open();

  latest().sends(pushedEvents.availability);

  expect(onAvailability).toHaveBeenCalledExactlyOnceWith({
    anyChannel: false,
    joinable: joinableWhenBusy,
  });
  expect(onViewers).not.toHaveBeenCalled();
});

test("a message that is not the contract's is ignored", () => {
  const { onViewers, onAvailability } = open();

  latest().sendsText("not json");
  latest().sends({ type: "tuners", free: 2 });
  latest().sends({ type: "viewers", viewers: { "7.1": 0 } });

  expect(onViewers).not.toHaveBeenCalled();
  expect(onAvailability).not.toHaveBeenCalled();
});

test("a snapshot whose availability cannot be read still delivers viewer counts", () => {
  const { onViewers, onAvailability } = open();

  latest().sends({
    ...pushedEvents.snapshot,
    availability: { anyChannel: "some", joinable: ["7.1"] },
  });

  expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewers);
  expect(onAvailability).not.toHaveBeenCalled();
});

test("a snapshot whose viewer counts cannot be read still delivers availability", () => {
  const { onViewers, onAvailability } = open();

  latest().sends({ ...pushedEvents.snapshot, viewers: { "7.1": "three" } });

  expect(onAvailability).toHaveBeenCalledExactlyOnceWith({ anyChannel: true });
  expect(onViewers).not.toHaveBeenCalled();
});

test("a snapshot with neither part readable delivers nothing", () => {
  const { onViewers, onAvailability } = open();

  latest().sends({ type: "snapshot" });
  latest().sends({ type: "snapshot", viewers: [], availability: null });

  expect(onViewers).not.toHaveBeenCalled();
  expect(onAvailability).not.toHaveBeenCalled();
});

test("an event delivers only the parts its type carries", () => {
  const { onViewers, onAvailability } = open();

  latest().sends({
    ...pushedEvents.viewers,
    availability: { anyChannel: true },
  });
  latest().sends({ ...pushedEvents.availability, viewers });

  expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewersWhenBusy);
  expect(onAvailability).toHaveBeenCalledExactlyOnceWith({
    anyChannel: false,
    joinable: joinableWhenBusy,
  });
});

test("an event of a type the page does not know is ignored, whatever it carries", () => {
  const { onViewers, onAvailability } = open();

  latest().sends({ ...pushedEvents.snapshot, type: "everything" });
  latest().sends({ ...pushedEvents.snapshot, type: "toString" });
  latest().sends({ ...pushedEvents.snapshot, type: undefined });
  latest().sends([pushedEvents.snapshot]);
  latest().sends(null);

  expect(onViewers).not.toHaveBeenCalled();
  expect(onAvailability).not.toHaveBeenCalled();
});

test("every part the contract's events carry is one the page passes on", () => {
  const parts = pushedEventSchema.options.flatMap((event) =>
    Object.keys(event.shape),
  );

  expect(new Set(parts)).toEqual(new Set(["type", "viewers", "availability"]));
});

test("a dropped connection is left to the browser, which reconnects by itself", () => {
  open();
  latest().opens();

  latest().drops();
  vi.advanceTimersByTime(60_000);

  expect(opened()).toHaveLength(1);
});

test("a stream the browser gave up on is opened again", () => {
  const { onViewers } = open();

  latest().givesUp();
  vi.advanceTimersByTime(999);
  expect(opened()).toHaveLength(1);
  vi.advanceTimersByTime(1);

  expect(opened()).toHaveLength(2);
  latest().opens();
  latest().sends(pushedEvents.snapshot);
  expect(onViewers).toHaveBeenCalledExactlyOnceWith(viewers);
});

test("each failed attempt waits twice as long, up to the longest wait", () => {
  open();

  for (const wait of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
    const before = opened().length;
    latest().givesUp();
    vi.advanceTimersByTime(wait - 1);
    expect(opened()).toHaveLength(before);
    vi.advanceTimersByTime(1);
    expect(opened()).toHaveLength(before + 1);
  }
});

test("the wait starts over once a stream has opened", () => {
  open();
  latest().givesUp();
  vi.advanceTimersByTime(1_000);
  latest().givesUp();
  vi.advanceTimersByTime(2_000);
  expect(opened()).toHaveLength(3);

  latest().opens();
  latest().givesUp();
  vi.advanceTimersByTime(1_000);

  expect(opened()).toHaveLength(4);
});

test("says when the stream opens and drops, once each", () => {
  const { onConnection } = open();

  latest().givesUp();
  expect(onConnection).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1_000);
  latest().opens();
  latest().drops();
  latest().drops();
  latest().opens();

  expect(onConnection.mock.calls).toEqual([[true], [false], [true]]);
});

test("a closed stream is not opened again and delivers nothing", () => {
  const { stream, onViewers, onConnection } = open();
  const first = latest();
  first.givesUp();

  stream.close();
  expect(first.readyState).toBe(2);
  vi.advanceTimersByTime(60_000);
  first.opens();
  first.sends(pushedEvents.snapshot);

  expect(opened()).toHaveLength(1);
  expect(onViewers).not.toHaveBeenCalled();
  expect(onConnection).not.toHaveBeenCalled();
});

test("closing ends the stream that is open", () => {
  const { stream, onViewers } = open();
  const first = latest();
  first.opens();

  stream.close();
  first.sends(pushedEvents.viewers);
  first.givesUp();
  vi.advanceTimersByTime(60_000);

  expect(first.readyState).toBe(2);
  expect(opened()).toHaveLength(1);
  expect(onViewers).not.toHaveBeenCalled();
});

test("a handler may close the stream when it drops, and it stays closed", () => {
  const { stream, onConnection } = open();
  onConnection.mockImplementation((connected: boolean) => {
    if (!connected) stream.close();
  });
  latest().opens();

  latest().givesUp();
  vi.advanceTimersByTime(60_000);

  expect(opened()).toHaveLength(1);
  expect(onConnection.mock.calls).toEqual([[true], [false]]);
});

test("a handler may close the stream halfway through a snapshot", () => {
  const { stream, onViewers, onAvailability } = open();
  onViewers.mockImplementation(() => stream.close());

  latest().sends(pushedEvents.snapshot);

  expect(onViewers).toHaveBeenCalledTimes(1);
  expect(onAvailability).not.toHaveBeenCalled();
});
