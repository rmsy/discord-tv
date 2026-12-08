import { availabilitySchema, type ChannelNumber } from "@discord-tv/shared";
import { describe, expect, test } from "vitest";
import type { HomeTuner, TunerDecision, TunerState } from "./state";
import {
  createTunerState,
  releaseTuner,
  requestTuner,
  setHomeTuners,
  tunerAvailability,
  tunerOpened,
} from "./tuners";

const NOW = 1_800_000_000_000;

/** Asks for each channel in turn, a second apart, and keeps the decisions. */
const ask = (
  state: TunerState,
  ...channels: ChannelNumber[]
): { state: TunerState; decisions: TunerDecision["kind"][] } => {
  const decisions: TunerDecision["kind"][] = [];
  channels.forEach((channel, index) => {
    const result = requestTuner(state, channel, NOW + index * 1000);
    state = result.state;
    decisions.push(result.decision.kind);
  });
  return { state, decisions };
};

/** Four tuners, with 2.1, 4.1, 5.1 and 8.1 on for friends. */
const allFourOn = (): TunerState =>
  ask(createTunerState(4), "2.1", "4.1", "5.1", "8.1").state;

const channelsOn = (state: TunerState): ChannelNumber[] =>
  state.slots.map((slot) => slot.channel);

const deepFreeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

describe("one tuner per channel (T1)", () => {
  test("any number of viewers on one channel use one slot", () => {
    const { state, decisions } = ask(
      createTunerState(4),
      ...Array.from({ length: 40 }, () => "7.1"),
    );

    expect(decisions).toEqual(["start", ...Array<string>(39).fill("join")]);
    expect(state.slots).toEqual([
      { channel: "7.1", resource: null, requestedAt: NOW },
    ]);
  });

  test("two requests for the same new channel at the same moment produce one allocation", () => {
    const first = requestTuner(createTunerState(4), "7.1", NOW);
    const second = requestTuner(first.state, "7.1", NOW);

    expect(first.decision).toEqual({ kind: "start" });
    expect(second.decision).toEqual({ kind: "join" });
    expect(second.state.slots).toHaveLength(1);
  });

  test("a join takes nothing and leaves the state as it was", () => {
    const { state } = ask(createTunerState(4), "7.1");

    expect(requestTuner(state, "7.1", NOW + 5000).state).toBe(state);
  });

  test("a channel that is on is joined, not started twice", () => {
    const state = tunerOpened(
      ask(createTunerState(1), "7.1").state,
      "7.1",
      "tuner0",
    );

    expect(requestTuner(state, "7.1", NOW + 5000)).toEqual({
      state,
      decision: { kind: "join" },
    });
  });
});

describe("the number of slots is the device's tuner count", () => {
  test.each([1, 2, 4, 6])(
    "a device with %i tuners gives that many channels and refuses one more",
    (tunerCount) => {
      const channels = Array.from(
        { length: tunerCount + 1 },
        (_, index) => `${index + 2}.1`,
      );
      const { state, decisions } = ask(
        createTunerState(tunerCount),
        ...channels,
      );

      expect(decisions).toEqual([
        ...Array<string>(tunerCount).fill("start"),
        "busy",
      ]);
      expect(state.tunerCount).toBe(tunerCount);
      expect(state.slots).toHaveLength(tunerCount);
    },
  );
});

describe("when every tuner is busy (T3)", () => {
  test("with four channels on, a fifth is refused with the four that can be joined", () => {
    const state = allFourOn();
    const fifth = requestTuner(state, "11.1", NOW + 9000);

    expect(fifth.decision).toEqual({
      kind: "busy",
      joinable: ["2.1", "4.1", "5.1", "8.1"],
    });
    expect(fifth.state).toBe(state);
  });

  test("a channel already on is joined", () => {
    const state = allFourOn();

    for (const channel of ["2.1", "4.1", "5.1", "8.1"]) {
      expect(requestTuner(state, channel, NOW + 9000)).toEqual({
        state,
        decision: { kind: "join" },
      });
    }
  });

  test("pages are told which channels can be joined, and no count of tuners (D5)", () => {
    const availability = tunerAvailability(allFourOn());

    expect(availability).toEqual({
      anyChannel: false,
      joinable: ["2.1", "4.1", "5.1", "8.1"],
    });
    expect(availabilitySchema.parse(availability)).toEqual(availability);
  });

  test("while a tuner is free, pages are told any channel can be watched", () => {
    expect(tunerAvailability(createTunerState(4))).toEqual({
      anyChannel: true,
    });
    expect(
      tunerAvailability(ask(createTunerState(4), "2.1", "4.1", "5.1").state),
    ).toEqual({ anyChannel: true });
  });
});

describe("a slot is released when its last viewer leaves", () => {
  test("the tuner goes to the next channel asked for", () => {
    const full = allFourOn();
    const state = releaseTuner(full, "4.1");

    expect(channelsOn(state)).toEqual(["2.1", "5.1", "8.1"]);
    expect(tunerAvailability(state)).toEqual({ anyChannel: true });
    expect(requestTuner(state, "11.1", NOW + 9000).decision).toEqual({
      kind: "start",
    });
  });

  test("a released channel is started again when asked for again", () => {
    const opened = tunerOpened(
      ask(createTunerState(4), "7.1").state,
      "7.1",
      "tuner2",
    );
    const again = requestTuner(releaseTuner(opened, "7.1"), "7.1", NOW + 60000);

    expect(again.decision).toEqual({ kind: "start" });
    expect(again.state.slots).toEqual([
      { channel: "7.1", resource: null, requestedAt: NOW + 60000 },
    ]);
  });

  test("releasing a channel that has no tuner changes nothing", () => {
    const state = allFourOn();

    expect(releaseTuner(state, "11.1")).toBe(state);
  });
});

describe("the tuner the device gave a channel", () => {
  test("is recorded on that channel's slot alone", () => {
    const state = tunerOpened(
      ask(createTunerState(4), "2.1", "7.1").state,
      "7.1",
      "tuner3",
    );

    expect(state.slots).toEqual([
      { channel: "2.1", resource: null, requestedAt: NOW },
      { channel: "7.1", resource: "tuner3", requestedAt: NOW + 1000 },
    ]);
  });

  test("is ignored for a channel released before the device answered", () => {
    const state = releaseTuner(ask(createTunerState(4), "7.1").state, "7.1");

    expect(tunerOpened(state, "7.1", "tuner3")).toBe(state);
  });
});

describe("a tuner in use at home (T4)", () => {
  const atHome: HomeTuner = { resource: "tuner2", channel: "5.1" };
  const three = ask(createTunerState(4), "2.1", "4.1", "8.1").state;

  test("counts as busy, and its channel cannot be joined", () => {
    const state = setHomeTuners(three, [atHome]);

    expect(tunerAvailability(state)).toEqual({
      anyChannel: false,
      joinable: ["2.1", "4.1", "8.1"],
    });
    expect(requestTuner(state, "5.1", NOW + 9000)).toEqual({
      state,
      decision: { kind: "busy", joinable: ["2.1", "4.1", "8.1"] },
    });
    expect(requestTuner(state, "11.1", NOW + 9000).decision.kind).toBe("busy");
    expect(requestTuner(state, "4.1", NOW + 9000).decision.kind).toBe("join");
  });

  test("frees when the device reports it idle", () => {
    const taken = setHomeTuners(three, [atHome]);
    const freed = setHomeTuners(taken, []);

    expect(freed.home).toEqual([]);
    expect(tunerAvailability(freed)).toEqual({ anyChannel: true });
    expect(requestTuner(freed, "11.1", NOW + 9000).decision).toEqual({
      kind: "start",
    });
  });

  test("is never shared: while a tuner is free, its channel gets a tuner of the server's own", () => {
    const state = setHomeTuners(createTunerState(4), [atHome]);
    const result = requestTuner(state, "5.1", NOW);

    expect(result.decision).toEqual({ kind: "start" });
    expect(channelsOn(result.state)).toEqual(["5.1"]);
    expect(result.state.home).toEqual([atHome]);
  });

  test("counts as busy when it was tuned by frequency and names no channel", () => {
    const state = setHomeTuners(createTunerState(1), [
      { resource: "tuner0", channel: null },
    ]);

    expect(requestTuner(state, "7.1", NOW).decision).toEqual({
      kind: "busy",
      joinable: [],
    });
    expect(tunerAvailability(state)).toEqual({
      anyChannel: false,
      joinable: [],
    });
  });

  test("every tuner in use at home leaves nothing to watch or join", () => {
    const state = setHomeTuners(
      createTunerState(4),
      ["2.1", "4.1", "5.1", "8.1"].map((channel, index) => ({
        resource: `tuner${index}`,
        channel,
      })),
    );

    expect(requestTuner(state, "2.1", NOW).decision).toEqual({
      kind: "busy",
      joinable: [],
    });
  });

  test("each report replaces the one before", () => {
    const first = setHomeTuners(createTunerState(4), [atHome]);
    const second = setHomeTuners(first, [
      { resource: "tuner0", channel: "8.1" },
    ]);

    expect(second.home).toEqual([{ resource: "tuner0", channel: "8.1" }]);
  });

  test("a tuner the device then gives the server stops counting as one at home", () => {
    // Whoever was on tuner2 stopped, and a friend asked before the next report.
    const starting = ask(setHomeTuners(createTunerState(2), [atHome]), "7.1");
    expect(tunerAvailability(starting.state).anyChannel).toBe(false);

    const state = tunerOpened(starting.state, "7.1", "tuner2");

    expect(state.home).toEqual([]);
    expect(tunerAvailability(state)).toEqual({ anyChannel: true });
  });

  test("a report that changes nothing gives back the same state", () => {
    const state = setHomeTuners(three, [atHome]);

    expect(setHomeTuners(state, [{ ...atHome }])).toBe(state);
    expect(setHomeTuners(three, [])).toBe(three);
    expect(setHomeTuners(state, [{ ...atHome, channel: "8.1" }])).not.toBe(
      state,
    );
  });

  test("the state keeps its own copy of a report, and only what it needs", () => {
    const tuner = {
      resource: "tuner2",
      channel: "5.1",
      TargetIP: "192.0.2.20",
    };
    const state = setHomeTuners(createTunerState(4), [tuner]);
    tuner.channel = "8.1";

    expect(state.home).toEqual([atHome]);
  });
});

describe("pure, with the clock passed in", () => {
  test("a slot's time is the time it was asked for at", () => {
    const { state } = requestTuner(createTunerState(4), "7.1", 12345);

    expect(state.slots[0]?.requestedAt).toBe(12345);
  });

  test("no function changes the state it is given", () => {
    const empty = deepFreeze(createTunerState(4));
    const one = deepFreeze(requestTuner(empty, "7.1", NOW).state);
    const opened = deepFreeze(tunerOpened(one, "7.1", "tuner0"));
    const reported: HomeTuner[] = deepFreeze([
      { resource: "tuner1", channel: "5.1" },
    ]);
    const withHome = deepFreeze(setHomeTuners(opened, reported));
    const full = deepFreeze(ask(withHome, "2.1", "4.1").state);

    expect(requestTuner(full, "11.1", NOW).decision.kind).toBe("busy");
    expect(requestTuner(full, "7.1", NOW).decision.kind).toBe("join");
    expect(tunerAvailability(full)).toEqual({
      anyChannel: false,
      joinable: ["7.1", "2.1", "4.1"],
    });
    expect(tunerOpened(full, "2.1", "tuner1").home).toEqual([]);
    expect(releaseTuner(full, "7.1").slots).toHaveLength(2);
    expect(setHomeTuners(full, []).home).toEqual([]);

    expect(channelsOn(full)).toEqual(["7.1", "2.1", "4.1"]);
    expect(full.home).toEqual([{ resource: "tuner1", channel: "5.1" }]);
    expect(empty).toEqual({ tunerCount: 4, slots: [], home: [] });
  });
});

// A stand-in for the device and the code around the allocator: it gives out
// tuners, lets someone at home take and free them, and reports what is in use
// at home late, the way a poll does. Seeded, so a failure can be run again.
describe("random runs against a pretend device", () => {
  /** mulberry32: a small seeded generator, so runs repeat. */
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** A tuner the device gave the server. */
  interface Stream {
    tuner: string;
    channel: ChannelNumber;
    /** The tuner's name once the device's reply has arrived. */
    resource: string | null;
  }

  const channels = ["2.1", "4.1", "5.1", "7.1", "8.1", "11.1", "13.1", "5007"];

  test.each(Array.from({ length: 50 }, (_, index) => index + 1))(
    "seed %i: slots in use never exceed the tuner count",
    (seed) => {
      const random = seeded(seed);
      const pick = <T>(items: readonly T[]): T | undefined =>
        items[Math.floor(random() * items.length)];

      // What the device has in use, which the allocator only hears about.
      const tunerCount = 1 + Math.floor(random() * 6);
      const tuners = Array.from(
        { length: tunerCount },
        (_, index) => `tuner${index}`,
      );
      let streams: Stream[] = [];
      let atHome: HomeTuner[] = [];
      const freeTuners = () =>
        tuners.filter(
          (tuner) =>
            !streams.some((stream) => stream.tuner === tuner) &&
            !atHome.some((taken) => taken.resource === tuner),
        );

      let state = createTunerState(tunerCount);

      for (let step = 0; step < 400; step++) {
        const roll = random();

        if (roll < 0.4) {
          // A friend asks for a channel.
          const channel = pick(channels)!;
          const before = state;
          const result = requestTuner(state, channel, NOW + step * 250);
          state = result.state;

          if (channelsOn(before).includes(channel)) {
            expect(result).toEqual({
              state: before,
              decision: { kind: "join" },
            });
          } else if (before.slots.length + before.home.length < tunerCount) {
            expect(result.decision).toEqual({ kind: "start" });
            const tuner = pick(freeTuners());
            if (tuner) {
              streams.push({ tuner, channel, resource: null });
            } else {
              // Someone at home got there first: the device refuses, and the
              // caller gives the slot back.
              state = releaseTuner(state, channel);
            }
          } else {
            expect(result).toEqual({
              state: before,
              decision: { kind: "busy", joinable: channelsOn(before) },
            });
          }
        } else if (roll < 0.55) {
          // The device's reply arrives and names the tuner.
          const stream = pick(streams.filter((stream) => !stream.resource));
          if (stream) {
            stream.resource = stream.tuner;
            state = tunerOpened(state, stream.channel, stream.tuner);
          }
        } else if (roll < 0.7) {
          // A channel's last viewer leaves.
          const leaving = pick(streams);
          if (leaving) {
            streams = streams.filter((stream) => stream !== leaving);
            state = releaseTuner(state, leaving.channel);
          }
        } else if (roll < 0.8) {
          // Someone at home starts watching.
          const resource = pick(freeTuners());
          if (resource) {
            const channel = random() < 0.2 ? null : pick(channels)!;
            atHome.push({ resource, channel });
          }
        } else if (roll < 0.88) {
          // Someone at home stops.
          const stopping = pick(atHome);
          atHome = atHome.filter((taken) => taken !== stopping);
        } else {
          // The poll reports the tuners at home.
          state = setHomeTuners(state, atHome);

          // Right after a report, what the allocator counts is what the
          // device has in use.
          expect(state.home).toEqual(atHome);
          expect(state.slots.length + state.home.length).toBeLessThanOrEqual(
            tunerCount,
          );
        }

        // After every step the server's slots are the tuners the device gave
        // it, one per channel in the order asked for, and never more than
        // the device has.
        expect(state.tunerCount).toBe(tunerCount);
        expect(state.slots.length).toBeLessThanOrEqual(tunerCount);
        expect(
          state.slots.map(({ channel, resource }) => ({ channel, resource })),
          `step ${step}`,
        ).toEqual(
          streams.map(({ channel, resource }) => ({ channel, resource })),
        );
        expect(new Set(channelsOn(state)).size).toBe(state.slots.length);
        expect(
          state.home.filter((taken) =>
            state.slots.some((slot) => slot.resource === taken.resource),
          ),
        ).toEqual([]);

        const full = state.slots.length + state.home.length >= tunerCount;
        expect(tunerAvailability(state)).toEqual(
          full
            ? { anyChannel: false, joinable: channelsOn(state) }
            : { anyChannel: true },
        );
      }
    },
  );
});
