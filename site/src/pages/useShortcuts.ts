import type { ChannelNowNext, ChannelNumber } from "@discord-tv/shared";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  mustAnswer,
  type Panel,
  type PlayerActions,
  type ScreenState,
} from "../player/PlayerScreen";
import { VOLUME_STEP, percentOf } from "../player/VolumeSlider";
import type { Player } from "./usePlayer";

type Granted = Extract<ScreenState, { access: "granted" }>;

/** How long a channel number waits for another key before it is tuned (D14). */
export const NUMBER_ENTRY_MS = 1_500;
/** The longest number the overlay takes, such as "55.12" and one more. */
const LONGEST_ENTRY = 6;

/**
 * The keyboard (P5, D6, D14): every key on the shortcut sheet, and typing a
 * channel number.
 *
 * It takes what the page is about to draw, after `useTracks`, and returns it
 * with the digits typed so far in `state.numberEntry`. A key does its work
 * through `player.actions`.
 *
 * A key is left alone while the viewer types in a field, holds Ctrl, Alt or
 * Cmd, or while a prompt that has to be answered is up: those prompts take
 * their own keys. A key that something on the page has already used, such
 * as Esc closing an overlay or an arrow moving the volume slider, never
 * reaches it.
 *
 * Where the page cannot set the volume (`canSetVolume` in ./volume), Up and
 * Down are left alone too: they would change a volume nobody hears.
 */
export function useShortcuts(
  player: Player,
  { canSetVolume = true }: { canSetVolume?: boolean } = {},
): Player {
  const [entry, setEntry] = useState<string | null>(null);
  const lastCaption = useRef<string | null>(null);

  const { state } = player;
  const captionTrack =
    state?.access === "granted" ? (state.picture?.captionTrack ?? null) : null;
  useEffect(() => {
    if (captionTrack !== null) lastCaption.current = captionTrack;
  }, [captionTrack]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      isTyping(event.target)
    ) {
      return;
    }
    const { state, actions } = player;
    if (state?.access !== "granted" || mustAnswer(state)) return;

    const key = keyOf(event);
    if (key === "Escape") {
      // The overlays close themselves on Esc, so it only gets here when
      // nothing but the digits is open.
      if (entry === null) return;
      setEntry(null);
    } else if (isDigit(key)) {
      if (event.repeat) return;
      setEntry((typed) => {
        // One period, and only after a digit.
        if (key === "." && (typed === null || typed.includes("."))) {
          return typed;
        }
        const next = (typed ?? "") + key;
        return next.length > LONGEST_ENTRY ? typed : next;
      });
    } else {
      const shortcut = SHORTCUTS.get(key);
      if (
        !shortcut ||
        // Shift with an arrow extends a selection.
        (event.shiftKey && key.startsWith("Arrow")) ||
        (event.repeat && !shortcut.repeats) ||
        (state.tuning !== null && !shortcut.whileTuning) ||
        shortcut.run({
          state,
          actions,
          lastCaption: lastCaption.current,
          canSetVolume,
        }) === false
      ) {
        return;
      }
    }
    event.preventDefault();
  });

  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const tuneTo = useEffectEvent((typed: string) => {
    setEntry(null);
    const { state, actions } = player;
    if (state?.access !== "granted" || mustAnswer(state)) return;
    const match = channelFor(typed, state.channels);
    if (match !== null) actions.tune(match);
  });

  useEffect(() => {
    if (entry === null) return;
    const timer = setTimeout(() => tuneTo(entry), NUMBER_ENTRY_MS);
    return () => clearTimeout(timer);
  }, [entry]);

  return useMemo(
    () =>
      // A prompt to answer puts the digits away: they are not tuned then.
      state?.access === "granted" && entry !== null && !mustAnswer(state)
        ? { ...player, state: { ...state, numberEntry: entry } }
        : player,
    [player, state, entry],
  );
}

/** What a key's work is done with. */
interface OnScreen {
  state: Granted;
  actions: PlayerActions;
  /** The caption track the viewer last had on, on any channel. */
  lastCaption: string | null;
  /** The chrome's `canSetVolume`: false leaves Up and Down alone. */
  canSetVolume: boolean;
}

interface Shortcut {
  /** Does what the sheet says. False when there was nothing to do. */
  run: (on: OnScreen) => void | false;
  /** Keeps going while the key is held down. */
  repeats?: boolean;
  /** Still works while the tuning screen covers the page. */
  whileTuning?: boolean;
}

type Picture = NonNullable<Granted["picture"]>;

function togglePanel({ state, actions }: OnScreen, panel: Panel) {
  if (state.open?.panel === panel) actions.close();
  else actions.open(panel);
}

/** A key that is about the channel on screen, so does nothing without one. */
const onPicture = (
  run: (picture: Picture, on: OnScreen) => void | false,
): Shortcut => ({
  run: (on) => (on.state.picture ? run(on.state.picture, on) : false),
});

const volume = (steps: 1 | -1): Shortcut => ({
  // On the slider's steps, so the two always agree.
  run: ({ state, actions, canSetVolume }) =>
    canSetVolume &&
    actions.setVolume(
      (percentOf(state.remembered.volume) + steps * VOLUME_STEP) / 100,
    ),
  repeats: true,
  whileTuning: true,
});

const step = (by: 1 | -1): Shortcut => ({
  run: ({ state, actions }) => {
    const from = state.tuning ?? state.picture?.channel ?? null;
    const to = stepFrom(state, from, by);
    if (to === null || to === from) return false;
    actions.tune(to);
  },
  whileTuning: true,
});

/** Every key on the shortcut sheet (D6) but the digits and Esc. */
export const SHORTCUTS = new Map<string, Shortcut>([
  [
    "m",
    {
      run: ({ state, actions }) => actions.setMuted(!state.muted),
      whileTuning: true,
    },
  ],
  ["ArrowUp", volume(1)],
  ["ArrowDown", volume(-1)],
  ["ArrowLeft", step(-1)],
  ["ArrowRight", step(1)],
  ["g", { run: (on) => togglePanel(on, "guide") }],
  [
    "s",
    onPicture((picture, { actions }) =>
      actions.toggleFavorite(picture.channel),
    ),
  ],
  [
    "c",
    onPicture(({ captionTrack, tracks }, { actions, lastCaption }) => {
      if (captionTrack !== null) return actions.setCaptionTrack(null);
      const again =
        tracks.captions.find(({ id }) => id === lastCaption) ??
        tracks.captions[0];
      if (!again) return false;
      actions.setCaptionTrack(again.id);
    }),
  ],
  ["a", onPicture((_, on) => togglePanel(on, "captions-audio"))],
  ["p", onPicture((_, { actions }) => actions.togglePictureInPicture())],
  [
    "f",
    { run: ({ actions }) => actions.toggleFullScreen(), whileTuning: true },
  ],
  ["?", { run: (on) => togglePanel(on, "shortcuts") }],
]);

/**
 * The channel a typed number means (D14): the one whose number is the same
 * with the dot left out, or the first whose number starts with it. A period
 * the viewer typed has to be where the number's is.
 */
export function channelFor(
  typed: string,
  channels: readonly ChannelNowNext[],
): ChannelNumber | null {
  const numbers = channels.map(({ number }) =>
    typed.includes(".") ? number : number.replace(".", ""),
  );
  const at = numbers.indexOf(typed);
  const index =
    at >= 0 ? at : numbers.findIndex((number) => number.startsWith(typed));
  return channels[index]?.number ?? null;
}

/**
 * The channel before or after `from`, wrapping at the ends: among the
 * favorites when the viewer has any, otherwise among every channel (D14).
 * From a channel that is not a favorite it goes to the nearest favorite in
 * the order channels are listed.
 */
function stepFrom(
  { channels, remembered }: Granted,
  from: ChannelNumber | null,
  by: 1 | -1,
): ChannelNumber | null {
  const favorites = new Set(remembered.favorites);
  const listed = channels.some(({ number }) => favorites.has(number));
  const count = channels.length;
  const at = channels.findIndex(({ number }) => number === from);
  // With nothing on, Right starts at the top and Left at the bottom.
  const start = at >= 0 ? at : by === 1 ? -1 : count;
  for (let moved = 1; moved <= count; moved++) {
    const channel = channels[(((start + by * moved) % count) + count) % count];
    if (channel && (!listed || favorites.has(channel.number))) {
      return channel.number;
    }
  }
  return null;
}

/** Letters whatever the case, a period from the number pad, the rest as is. */
function keyOf(event: KeyboardEvent): string {
  // A comma where that is the decimal mark, but not Delete with NumLock off.
  if (event.code === "NumpadDecimal" && event.key.length === 1) return ".";
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

const isDigit = (key: string) => /^[0-9.]$/.test(key);

/** Inputs that take a single press without typing text. */
const NOT_TYPED = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** The viewer is typing in a field, where every key is theirs. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) return !NOT_TYPED.has(target.type);
  return (
    target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
  );
}
