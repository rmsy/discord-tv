import { scenes } from "@discord-tv/shared/fixtures";
import { beforeEach, describe, expect, test } from "vitest";
import {
  browserMemory,
  browserStore,
  nothingRemembered,
  type BrowserMemory,
} from "./storage";
import { storeWithNoStorage } from "./testing";

/** A second visit: a new page over whatever the browser kept. */
const visit = () => browserMemory(browserStore());

beforeEach(() => {
  localStorage.clear();
});

describe("what the browser remembers", () => {
  test("a first visit remembers nothing, and has no favorites", () => {
    expect(visit().remembered()).toEqual({
      lastChannel: null,
      volume: 1,
      favorites: [],
      drawerTab: null,
    });
    // The first visit the screens are drawn from starts the same way.
    expect(visit().remembered()).toEqual(scenes.firstVisit.remembered);
    expect(visit().passcode()).toBeNull();
  });

  test.each([
    { lastChannel: "55.12" },
    { volume: 0.35 },
    { volume: 0 },
    { favorites: ["7.1", "11.1", "5007"] },
    { drawerTab: "favorites" as const },
    { drawerTab: "all" as const },
  ])("%o comes back on the next visit", (change) => {
    visit().remember(change);

    expect(visit().remembered()).toEqual({ ...nothingRemembered, ...change });
  });

  test("the passcode comes back on the next visit", () => {
    visit().keepPasscode("open sesame/1");

    expect(visit().passcode()).toBe("open sesame/1");
  });

  test("remembering one value leaves the others as they were", () => {
    const memory = visit();
    memory.remember({ lastChannel: "7.1", volume: 0.5, favorites: ["7.1"] });

    memory.remember({ volume: 0.8 });
    memory.remember({ favorites: [] });
    memory.remember({ lastChannel: null, drawerTab: "all" });

    expect(visit().remembered()).toEqual({
      lastChannel: null,
      volume: 0.8,
      favorites: [],
      drawerTab: "all",
    });
  });

  test("two tabs changing different values do not undo each other", () => {
    const one = visit();
    const other = visit();

    one.remember({ favorites: ["7.1"] });
    other.remember({ volume: 0.2 });

    expect(visit().remembered()).toMatchObject({
      favorites: ["7.1"],
      volume: 0.2,
    });
  });

  test("a value that no longer fits reads as on a first visit, alone", () => {
    visit().remember({ lastChannel: "7.1", favorites: ["9.1"] });
    localStorage.setItem("discord-tv:volume", "7");
    localStorage.setItem("discord-tv:favorites", "{not json");
    localStorage.setItem("discord-tv:drawerTab", '"guide"');

    expect(visit().remembered()).toEqual({
      lastChannel: "7.1",
      volume: 1,
      favorites: [],
      drawerTab: null,
    });
  });

  test("changing what a first visit handed back changes no other first visit", () => {
    const { favorites } = visit().remembered();

    favorites.push("7.1");

    expect(visit().remembered().favorites).toEqual([]);
    expect(nothingRemembered.favorites).toEqual([]);
  });

  test("only the four values are kept, whatever else is handed over", () => {
    const more = { volume: 0.5, passcode: "nope", name: "Sam" };

    visit().remember(more);

    expect(visit().passcode()).toBeNull();
    expect(Object.keys(localStorage)).toEqual(["discord-tv:volume"]);
  });
});

describe("when browser storage is unavailable", () => {
  function refusingEverything(): Storage {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    return {
      length: 0,
      clear: refuse,
      getItem: refuse,
      key: refuse,
      removeItem: refuse,
      setItem: refuse,
    };
  }

  /** Saves nothing new, as a full or private browser does, but still reads. */
  function refusingWrites(): Storage {
    return {
      length: 0,
      clear: () => localStorage.clear(),
      getItem: (key) => localStorage.getItem(key),
      key: (index) => localStorage.key(index),
      removeItem: (key) => localStorage.removeItem(key),
      setItem: () => {
        throw new DOMException("Quota exceeded.", "QuotaExceededError");
      },
    };
  }

  const cases: [string, () => BrowserMemory][] = [
    ["reading localStorage throws", () => browserMemory(storeWithNoStorage())],
    [
      "every call throws",
      () => browserMemory(browserStore(refusingEverything)),
    ],
    ["writes throw", () => browserMemory(browserStore(refusingWrites))],
  ];

  test.each(cases)(
    "%s: it starts as a first visit and keeps working until the page closes",
    (_what, open) => {
      const memory = open();
      expect(memory.remembered()).toEqual(nothingRemembered);
      expect(memory.passcode()).toBeNull();

      memory.remember({ lastChannel: "7.1", volume: 0.4 });
      memory.remember({ favorites: ["7.1", "9.1"], drawerTab: "favorites" });
      memory.keepPasscode("open sesame");

      expect(memory.remembered()).toEqual({
        lastChannel: "7.1",
        volume: 0.4,
        favorites: ["7.1", "9.1"],
        drawerTab: "favorites",
      });
      expect(memory.passcode()).toBe("open sesame");
    },
  );

  test.each(cases)(
    "%s: nothing is remembered on the next visit",
    (_what, open) => {
      open().remember({ lastChannel: "7.1", favorites: ["7.1"] });
      open().keepPasscode("open sesame");

      expect(open().remembered()).toEqual(nothingRemembered);
      expect(open().passcode()).toBeNull();
      expect(localStorage).toHaveLength(0);
    },
  );

  test("a write that is refused wins over the older value still in storage", () => {
    visit().remember({ volume: 0.9 });
    const memory = browserMemory(browserStore(refusingWrites));
    expect(memory.remembered().volume).toBe(0.9);

    memory.remember({ volume: 0.1 });

    expect(memory.remembered().volume).toBe(0.1);
  });
});
