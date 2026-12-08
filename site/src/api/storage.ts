import { rememberedSchema, type Remembered } from "@discord-tv/shared";
import type { z } from "zod";

/** A place to keep strings by name. */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * The browser's storage, or memory where it cannot be used. A browser can
 * refuse storage outright or refuse a single write, and either way the page
 * keeps working: what could not be saved is held until the page closes.
 *
 * @param open Returns the storage. Reading `localStorage` can itself throw.
 */
export function browserStore(
  open: () => Storage = () => localStorage,
): KeyValueStore {
  let storage: Storage | null = null;
  try {
    storage = open();
  } catch {
    // Refused. Everything is held in memory.
  }
  const unsaved = new Map<string, string>();

  return {
    get(key) {
      const held = unsaved.get(key);
      if (held !== undefined) return held;
      try {
        return storage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        if (storage) {
          storage.setItem(key, value);
          unsaved.delete(key);
          return;
        }
      } catch {
        // Refused. Held in memory below.
      }
      unsaved.set(key, value);
    },
  };
}

/** What a first visit starts from. */
export const nothingRemembered: Remembered = {
  lastChannel: null,
  volume: 1,
  favorites: [],
  drawerTab: null,
};

const PREFIX = "discord-tv:";
const PASSCODE_KEY = `${PREFIX}passcode`;
const shape = rememberedSchema.shape;

export interface BrowserMemory {
  /**
   * What this browser remembers (C3, C4, D13). Favorites are only ever the
   * ones chosen in this browser.
   */
  remembered(): Remembered;
  /** Remembers the values given and leaves the others as they are. */
  remember(change: Partial<Remembered>): void;
  /** The passcode kept from an earlier link, or null. */
  passcode(): string | null;
  keepPasscode(passcode: string): void;
}

/**
 * What the page keeps in the browser between visits. None of it is sent
 * anywhere. Each value has its own entry, so two tabs changing different
 * values do not undo each other. A value that is missing or no longer fits
 * the contract reads as it would on a first visit.
 */
export function browserMemory(
  store: KeyValueStore = browserStore(),
): BrowserMemory {
  function read<K extends keyof Remembered>(
    key: K,
    schema: z.ZodType<Remembered[K]>,
  ): Remembered[K] {
    const raw = store.get(PREFIX + key);
    try {
      if (raw !== null) return schema.parse(JSON.parse(raw));
    } catch {
      // Not what this page wrote. Read as on a first visit.
    }
    // A copy, so a caller that changes it does not change every first visit.
    return structuredClone(nothingRemembered[key]);
  }

  return {
    remembered: () => ({
      lastChannel: read("lastChannel", shape.lastChannel),
      volume: read("volume", shape.volume),
      favorites: read("favorites", shape.favorites),
      drawerTab: read("drawerTab", shape.drawerTab),
    }),
    // Named one by one, so nothing else a caller holds is ever kept.
    remember({ lastChannel, volume, favorites, drawerTab }) {
      const change = { lastChannel, volume, favorites, drawerTab };
      for (const [key, value] of Object.entries(change)) {
        if (value !== undefined) store.set(PREFIX + key, JSON.stringify(value));
      }
    },
    passcode: () => store.get(PASSCODE_KEY) || null,
    keepPasscode(passcode) {
      store.set(PASSCODE_KEY, passcode);
    },
  };
}
