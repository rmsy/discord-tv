// Who gets a tuner (T1, T3, T4). The device gives every connection a tuner of
// its own and never shares one, so the server holds one per channel and puts
// every viewer of that channel on it. A tuner someone at home is using is
// busy, and is not the server's to share.
import type { ChannelNumber } from "@discord-tv/shared";
import type { TunerState, TunersCore } from "./state";

const hasSlot = (state: TunerState, channel: ChannelNumber): boolean =>
  state.slots.some((slot) => slot.channel === channel);

/** The device has a tuner that neither the server nor anyone at home is on. */
const hasFreeTuner = (state: TunerState): boolean =>
  state.slots.length + state.home.length < state.tunerCount;

/**
 * The channels the server has a tuner for, in the order they were asked for.
 * One that is still starting counts: asking for it joins it.
 */
const joinableChannels = (state: TunerState): ChannelNumber[] =>
  state.slots.map((slot) => slot.channel);

export const createTunerState: TunersCore["createTunerState"] = (
  tunerCount,
) => ({ tunerCount, slots: [], home: [] });

/**
 * A channel someone at home is on is not joined (T4). While a tuner is free
 * the server takes one of its own for that channel, and when none is free the
 * request is refused like any other.
 */
export const requestTuner: TunersCore["requestTuner"] = (
  state,
  channel,
  now,
) => {
  if (hasSlot(state, channel)) {
    return { state, decision: { kind: "join" } };
  }
  if (!hasFreeTuner(state)) {
    return {
      state,
      decision: { kind: "busy", joinable: joinableChannels(state) },
    };
  }
  return {
    state: {
      ...state,
      slots: [...state.slots, { channel, resource: null, requestedAt: now }],
    },
    decision: { kind: "start" },
  };
};

/**
 * Does nothing for a channel that has no slot, as when it was released before
 * the device answered. The caller must not pass on the reply to a request it
 * has given up on: a channel can be released and asked for again before that
 * reply comes, and nothing here tells the two requests apart.
 *
 * A tuner the device names as the server's is not in use at home, whatever
 * the last report said: whoever was on it has stopped since.
 */
export const tunerOpened: TunersCore["tunerOpened"] = (
  state,
  channel,
  resource,
) => {
  if (!hasSlot(state, channel)) {
    return state;
  }
  return {
    ...state,
    slots: state.slots.map((slot) =>
      slot.channel === channel ? { ...slot, resource } : slot,
    ),
    home: state.home.filter((tuner) => tuner.resource !== resource),
  };
};

export const releaseTuner: TunersCore["releaseTuner"] = (state, channel) =>
  hasSlot(state, channel)
    ? {
        ...state,
        slots: state.slots.filter((slot) => slot.channel !== channel),
      }
    : state;

/**
 * The caller tells the tuners at home from the server's own, as "Someone
 * watching in the HDHomeRun app" in docs/findings/device.md describes, and
 * reports each tuner at home once. It sees more of the device than this
 * state holds, so its report is taken as it is. Only the two fields are
 * kept. A report that changes nothing gives back the state it was given.
 */
export const setHomeTuners: TunersCore["setHomeTuners"] = (state, reported) => {
  const unchanged =
    reported.length === state.home.length &&
    reported.every(
      (tuner, index) =>
        tuner.resource === state.home[index]?.resource &&
        tuner.channel === state.home[index]?.channel,
    );
  return unchanged
    ? state
    : {
        ...state,
        home: reported.map(({ resource, channel }) => ({ resource, channel })),
      };
};

export const tunerAvailability: TunersCore["tunerAvailability"] = (state) =>
  hasFreeTuner(state)
    ? { anyChannel: true }
    : { anyChannel: false, joinable: joinableChannels(state) };
