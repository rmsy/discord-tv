import { expect, test } from "vitest";
import { FakeClock } from "./fake-clock";

test("starts at the real time unless given another", () => {
  const before = Date.now();
  const now = new FakeClock().now();
  expect(now).toBeGreaterThanOrEqual(before);
  expect(now).toBeLessThanOrEqual(Date.now());
  expect(new FakeClock(1000).now()).toBe(1000);
});

test("time moves only when it is advanced", () => {
  const clock = new FakeClock(1000);
  const ran: number[] = [];
  clock.setTimeout(() => ran.push(clock.now()), 500);

  clock.advance(499);
  expect(ran).toEqual([]);
  expect(clock.now()).toBe(1499);

  clock.advance(1);
  expect(ran).toEqual([1500]);
  clock.advance(10_000);
  expect(ran).toEqual([1500]);
});

test("tasks run in order, each at its own moment", () => {
  const clock = new FakeClock(0);
  const ran: string[] = [];
  const note = (name: string) => () => ran.push(`${name} at ${clock.now()}`);
  clock.setTimeout(note("late"), 300);
  clock.setTimeout(note("early"), 100);
  clock.setTimeout(note("first of a tie"), 200);
  clock.setTimeout(note("second of a tie"), 200);

  clock.advance(1000);

  expect(ran).toEqual([
    "early at 100",
    "first of a tie at 200",
    "second of a tie at 200",
    "late at 300",
  ]);
  expect(clock.now()).toBe(1000);
});

test("a task that sets another runs it inside the same stretch", () => {
  const clock = new FakeClock(0);
  const ran: number[] = [];
  const everySecond = (): void => {
    ran.push(clock.now());
    clock.setTimeout(everySecond, 1000);
  };
  clock.setTimeout(everySecond, 1000);

  clock.advance(3500);

  expect(ran).toEqual([1000, 2000, 3000]);
  expect(clock.pending).toBe(1);
});

test("a cancelled task never runs", () => {
  const clock = new FakeClock(0);
  const ran: string[] = [];
  const cancel = clock.setTimeout(() => ran.push("cancelled"), 100);
  clock.setTimeout(() => ran.push("kept"), 100);
  expect(clock.pending).toBe(2);

  cancel();
  expect(clock.pending).toBe(1);
  clock.advance(100);

  expect(ran).toEqual(["kept"]);
  expect(clock.pending).toBe(0);
});
