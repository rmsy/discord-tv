// The live state of the page: the home server's answers, the picture and
// what the browser remembers, turned into what `PlayerScreen` draws and what
// its actions do. `PlayerPage` and `PhonePage` both draw from this.
import {
  logoUrl,
  tuneFailureSchema,
  type Availability,
  type ChannelNowNext,
  type ChannelNumber,
  type DrawerTab,
  type GuideResponse,
  type HeartbeatResponse,
  type Remembered,
  type SessionId,
  type StillWatching,
  type StreamTracks,
  type Timestamp,
  type TuneFailure,
  type ViewerCounts,
  type WatchRequest,
  type WatchResponse,
} from "@discord-tv/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { startAnalytics, track } from "../analytics";
import {
  browserMemory,
  createHomeServerClient,
  loadSiteConfig,
  onInteraction,
  reloadedWithNothingOn,
  reloadSite,
  shouldReloadFor,
  startHeartbeat,
  takePasscode,
  type EventStream,
  type Heartbeat,
  type HomeServerClient,
  type Refusal,
} from "../api";
import type {
  Controls,
  Panel,
  PlayerActions,
  ScreenState,
} from "../player/PlayerScreen";
import { isOnNow } from "../guide/timeline";
import { traceToHomeServer } from "../monitoring/propagation";
import { HANDOFF } from "../states/motion";
import { findLogos, type LogoFinder } from "../ui";
import {
  createVideoEngine,
  type ClockTiming,
  type VideoEngine,
  type VideoError,
  type VideoState,
} from "../video";

export interface Player {
  /**
   * What `PlayerScreen` draws. Null until the home server has answered for
   * the first time, or failed to.
   */
  state: ScreenState | null;
  actions: PlayerActions;
  /**
   * Plays the picture: `<Picture engine>` goes in `PlayerScreen`'s `video`
   * slot. Null until the page has started, and when there is no passcode.
   */
  engine: VideoEngine | null;
  /** The engine's own state at this drawing: what the stream carries, for one. */
  video: VideoState | null;
  /**
   * Where each channel's logo is on the home server, with the passcode, as
   * the stream's addresses are (D33). It goes to `Logos`, around the screen.
   */
  logos: LogoFinder;
}

/** How often the wall clock the screens draw from moves on. */
const TICK_MS = 10_000;
/** How long the offline screen waits before it checks by itself. */
const CHECK_AGAIN_MS = 30_000;
/** The longest what is on now and next goes without being asked for again. */
const CHANNELS_GOOD_FOR_MS = 15 * 60_000;
/**
 * The least time between two such requests, whatever the programmes' times
 * say, and between two tries for a day of the guide that will not come.
 */
const ASK_AT_MOST_EVERY_MS = 60_000;
const GUIDE_GOOD_FOR_MS = 15 * 60_000;
/** How long the tuning screen waits for a stream that is loaded to move. */
const PICTURE_WAIT_MS = 10_000;
/**
 * How long a channel that stopped by itself is left before it is asked for
 * again: the home server takes a moment to clear it away.
 */
const ASK_AGAIN_AFTER_MS = 3_000;
/** How many times running the page asks again for a channel that stopped. */
const ASKS_AGAIN = 2;
/** A picture that has played this long has not stopped straight away. */
const STEADY_AFTER_MS = 60_000;
const HALF_HOUR_MS = 30 * 60_000;
/** How often a page left open asks whether a newer site is out. */
const SITE_VERSION_EVERY_MS = 60 * 60_000;
/**
 * How long the viewer leaves the page alone before a newer site may reload
 * it under a menu they have open.
 */
const LEFT_ALONE_MS = 2 * 60_000;
/** Who the offline screen names when the site's own settings cannot be read. */
const SOMEONE = "whoever sent you the link";

/**
 * The tracks a picture has before `useTracks` fills them from the stream. Until
 * the stream starts, the menu lists none.
 */
const NO_TRACKS: StreamTracks = { captions: [], audio: [] };

/** One day of the guide as the home server answered it. */
interface GuideDay {
  /** The window that was asked for. */
  key: string;
  fetchedAt: Timestamp;
  window: GuideResponse;
}

/** Everything the page holds. `screenOf` turns it into a `ScreenState`. */
interface Live {
  access: "starting" | "granted" | "private" | "offline";
  /** The wall clock. Every change to anything here moves it. */
  now: Timestamp;
  contactName: string;
  lastCheckedAt: Timestamp;
  channels: ChannelNowNext[];
  viewers: ViewerCounts;
  availability: Availability;
  remembered: Remembered;
  /** The channel this page's session is on. */
  channel: ChannelNumber | null;
  tuning: ChannelNumber | null;
  failure: { channel: ChannelNumber; error: TuneFailure } | null;
  controls: Controls;
  open: Panel | null;
  guideDay: number;
  /** By day: 0 is today. */
  guide: Readonly<Record<number, GuideDay>>;
  drawerTab: DrawerTab;
  /** On this browser's clock, as `now` is. */
  stillWatching: StillWatching | null;
  video: VideoState | null;
}

/** What every way of ending up with no channel on has in common. */
const NOTHING_ON = {
  channel: null,
  tuning: null,
  failure: null,
  stillWatching: null,
} satisfies Partial<Live>;

/** D13: Favorites when the viewer has any, unless they last used the other tab. */
const tabToOpenOn = ({ drawerTab, favorites }: Remembered): DrawerTab =>
  drawerTab ?? (favorites.length > 0 ? "favorites" : "all");

function startingFrom(remembered: Remembered): Live {
  return {
    access: "starting",
    now: Date.now(),
    contactName: SOMEONE,
    lastCheckedAt: 0,
    channels: [],
    viewers: {},
    availability: { anyChannel: true },
    remembered,
    channel: null,
    tuning: null,
    failure: null,
    controls: "shown",
    open: null,
    guideDay: 0,
    guide: {},
    drawerTab: tabToOpenOn(remembered),
    stillWatching: null,
    video: null,
  };
}

/**
 * The part of a day the guide shows, on the viewer's own clock (D29). Today
 * runs from the half hour that is going to midnight, and tomorrow is the
 * whole day.
 */
function guideWindow(now: Timestamp, day: number) {
  const midnight = (daysOn: number) => {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    // By the calendar, so a day with a clock change is as long as it is.
    date.setDate(date.getDate() + daysOn);
    return date.getTime();
  };
  const from =
    day === 0 ? Math.floor(now / HALF_HOUR_MS) * HALF_HOUR_MS : midnight(day);
  return { from, to: midnight(day + 1) };
}

const guideKey = ({ from, to }: { from: Timestamp; to: Timestamp }) =>
  `${from}-${to}`;

/**
 * What the guide shows until the home server has answered for its window:
 * what is on now and next, which the page already has.
 */
function guideSketch(
  live: Live,
  from: Timestamp,
  to: Timestamp,
): GuideResponse {
  return {
    from,
    to,
    guideEndsAt: null,
    channels: live.channels.map(({ number, now, next }) => ({
      number,
      programmes: [now, next].flatMap((programme) =>
        programme && programme.startsAt < to && programme.endsAt > from
          ? [programme]
          : [],
      ),
    })),
  };
}

function screenOf(live: Live): ScreenState | null {
  if (live.access === "starting") return null;
  if (live.access === "private") return { access: "private" };
  if (live.access === "offline") {
    return {
      access: "offline",
      config: { contactName: live.contactName },
      lastCheckedAt: live.lastCheckedAt,
    };
  }

  const { now, channel, remembered } = live;
  let open: Extract<ScreenState, { access: "granted" }>["open"] = null;
  if (live.open === "guide") {
    const asked = guideWindow(now, live.guideDay);
    const held = live.guide[live.guideDay]?.window;
    // An answer for an earlier half hour of the same day stands until the
    // next one comes. One for another day does not.
    const stands = held && held.from < asked.to && held.to > asked.from;
    open = {
      panel: "guide",
      day: live.guideDay,
      window: stands ? held : guideSketch(live, asked.from, asked.to),
    };
  } else if (live.open !== null) {
    open = { panel: live.open };
  }

  return {
    access: "granted",
    now,
    channels: movedOnTo(live.channels, now),
    viewers: live.viewers,
    availability: live.availability,
    remembered: { volume: remembered.volume, favorites: remembered.favorites },
    picture:
      channel === null
        ? null
        : {
            channel,
            tracks: NO_TRACKS,
            captionTrack: null,
            audioTrack: "",
          },
    tuning: live.tuning,
    failure: live.failure,
    muted: live.video?.muted ?? true,
    // With nothing on there is only the top bar, and it stays.
    controls: channel === null ? "shown" : live.controls,
    open,
    drawerTab: live.drawerTab,
    stillWatching: live.stillWatching,
    // Ticket 33's `useShortcuts` fills this in.
    numberEntry: null,
  };
}

/**
 * What the page's own re-ask tells the home server, so that the idle time
 * carries on (T6). With no moments, before any heartbeat was answered or
 * after "Keep watching", it counts as choosing the channel.
 */
function retryOf({ stillWatching }: Live): WatchRequest["retry"] {
  if (!stillWatching) return undefined;
  return { asksInMs: stillWatching.asksAt - Date.now() };
}

/** The contract's refusals the viewer is shown, and "could not be tuned" for the rest. */
function tuneFailureOf(error: Refusal): TuneFailure {
  return tuneFailureSchema.safeParse(error).data ?? { error: "tune_failed" };
}

/**
 * What is on now and next at `at`. A programme can end a minute before the
 * list is asked for again, and in that minute the one after it is on: the
 * guide says so by the clock, and so does every other screen.
 */
function movedOnTo(channels: ChannelNowNext[], at: Timestamp) {
  return channels.map((channel) => {
    const { now, next } = channel;
    if (now && at < now.endsAt) return channel;
    if (!next || at < next.startsAt) {
      return now ? { ...channel, now: null } : channel;
    }
    return { ...channel, now: isOnNow(next, at) ? next : null, next: null };
  });
}

/** When what is on now and next has to be asked for again. */
function channelsStaleAt(channels: ChannelNowNext[], fetchedAt: Timestamp) {
  let staleAt = fetchedAt + CHANNELS_GOOD_FOR_MS;
  for (const { now, next } of channels) {
    // A programme ending, or the first one the guide has starting.
    const changesAt = now?.endsAt ?? next?.startsAt;
    if (changesAt !== undefined) staleAt = Math.min(staleAt, changesAt);
  }
  return Math.max(staleAt, fetchedAt + ASK_AT_MOST_EVERY_MS);
}

/**
 * The page's state and everything that changes it, outside React. Making one
 * does nothing: `start` begins, and the function it returns ends everything
 * and leaves it ready to start again, which is what React's strict mode does
 * in development.
 */
function createPlayer() {
  const memory = browserMemory();
  const listeners = new Set<() => void>();
  let live = startingFrom(memory.remembered());

  // What a run of the page holds. All of it is let go of in `end`.
  let lifetime = new AbortController();
  let passcode: string | null = null;
  let client: HomeServerClient | null = null;
  let homeServerUrl = "";
  let engine: VideoEngine | null = null;
  let events: EventStream | null = null;
  let heartbeat: Heartbeat | null = null;
  /** The session the home server gave this page. It outlasts a channel. */
  let session: SessionId | null = null;
  /** The answer that put the channel that is on there, and when it came. */
  let on: { answer: WatchResponse; at: Timestamp } | null = null;
  /** The watch request that has not been answered yet. */
  let asking: AbortController | null = null;
  /** True from loading a stream until its picture moves. */
  let arriving = false;
  /** True while a picture that has just arrived settles in (D4). */
  let settling = false;
  /** How many times running a channel that stopped was asked for again. */
  let asksAgain = 0;
  /** "Keep watching" was pressed with no heartbeat to send it. */
  let keptWatching = false;
  /** True once the viewer chose "Stop", or did not answer. */
  let left = false;
  /** When the picture that is on first moved. Null until it does. */
  let steadySince: Timestamp | null = null;
  let checking: Promise<Live["access"]> | null = null;
  /**
   * The build of the site `/config` named, other than this page's: the page
   * reloads for it once it is quiet. Null until then.
   */
  let newerSite: string | null = null;
  /** The page loaded again with nothing on, and starts with nothing on. */
  let reopenedWithNothingOn = false;
  /** When the viewer last pressed, clicked, scrolled or typed. */
  let touchedAt = 0;
  let channelsAt = 0;
  let refreshing = false;
  /**
   * The logos of the channels as last listed, worked out once for each list
   * and each passcode and home server it was for.
   */
  let logos: {
    of: [ChannelNowNext[], string | null, string];
    find: LogoFinder;
  } | null = null;
  /**
   * The channel on screen, and since when it has been seen without a break,
   * for Analytics. Null while nothing is seen (`seenNow`).
   */
  let seen: { channel: ChannelNumber; since: Timestamp } | null = null;
  /** The channel last counted as come on, until nothing is on. */
  let cameOn: ChannelNumber | null = null;
  /** When each window of the guide was last asked for, until it is answered. */
  const guideAsked = new Map<string, Timestamp>();
  type Timer = ReturnType<typeof setTimeout> | undefined;
  let tickTimer: Timer;
  let checkTimer: Timer;
  let againTimer: Timer;
  let revealTimer: Timer;
  let settleTimer: Timer;
  let siteVersionTimer: Timer;

  const actions: PlayerActions = {
    tune,
    stay: () => update({ failure: null }),
    play: resume,
    setMuted: (muted) => engine?.setMuted(muted),
    setVolume(volume) {
      const clamped = Math.min(Math.max(volume, 0), 1);
      engine?.setVolume(clamped);
      remember({ volume: clamped });
    },
    togglePictureInPicture: () => engine?.togglePictureInPicture(),
    toggleFullScreen: () => engine?.toggleFullScreen(),
    setControls(controls) {
      // The tuning screen hands over to the picture alone (D4). Focus going
      // back to where it was is enough for the chrome to ask, so it is not
      // answered until the picture has settled.
      if (live.tuning !== null || settling) return;
      if (controls !== live.controls) update({ controls });
    },
    open(panel) {
      if (panel !== live.open) {
        if (panel === "guide") track("guide_opened");
        if (panel === "drawer") track("channels_opened");
      }
      update({
        open: panel,
        ...(panel === "drawer" && { drawerTab: tabToOpenOn(live.remembered) }),
        ...(panel === "guide" && { guideDay: 0 }),
      });
      void wantGuide();
    },
    close: () => update({ open: null }),
    setDrawerTab(tab) {
      remember({ drawerTab: tab });
      update({ drawerTab: tab });
    },
    toggleFavorite(channel) {
      const { favorites } = live.remembered;
      const removed = favorites.includes(channel);
      track("favorite_changed", {
        channel,
        change: removed ? "removed" : "added",
      });
      remember({
        favorites: removed
          ? favorites.filter((favorite) => favorite !== channel)
          : [...favorites, channel],
      });
    },
    setGuideDay(day) {
      update({ guideDay: day });
      void wantGuide();
    },
    // Placeholders: `useTracks` replaces these two.
    setCaptionTrack: () => {},
    setAudioTrack: () => {},
    keepWatching() {
      if (promptUp()) track("still_watching", { answer: "kept" });
      // Between heartbeats, while a stopped channel is asked for again, the
      // next heartbeat tells it.
      if (heartbeat) heartbeat.keepWatching();
      else keptWatching = true;
      // Put away at once. The answer brings the next two moments.
      update({ stillWatching: null });
    },
    stop: () => leave("stopped"),
    checkNow: () => void check(),
  };
  let snapshot: Player = snapshotOf();

  function snapshotOf(): Player {
    const { channels } = live;
    const of = [channels, passcode, homeServerUrl] as const;
    if (!logos || logos.of.some((part, at) => part !== of[at])) {
      const key = passcode;
      // Without a passcode no address would be let in.
      const find: LogoFinder =
        key === null
          ? () => null
          : findLogos(channels, ({ id }) => logoUrl(homeServerUrl, id, key));
      logos = { of: [...of], find };
    }
    return {
      state: screenOf(live),
      actions,
      engine,
      video: live.video,
      logos: logos.find,
    };
  }

  function update(change: Partial<Live>) {
    const before = live;
    live = { ...live, ...change, now: Date.now() };
    noteUsage(before);
    snapshot = snapshotOf();
    for (const listener of [...listeners]) listener();
    reloadWhenQuiet();
  }

  /**
   * Counts in Analytics what changed on screen, however it came about, so
   * that the browser's own controls count as the page's do: a channel coming
   * on or going off, one that could not be had, the offline and private
   * screens, and the sound coming on and the picture going full screen or
   * into picture in picture.
   */
  function noteUsage(before: Live) {
    if (live.access !== before.access) {
      if (live.access === "offline") track("offline_shown");
      if (live.access === "private") track("private_shown");
    }
    // On once the tuning screen hands over to its picture. A channel asked
    // for again by itself, or that never showed, is not counted again.
    if (live.channel === null) cameOn = null;
    else if (live.tuning === null && live.channel !== cameOn) {
      cameOn = live.channel;
      track("channel_tuned", { channel: cameOn });
    }
    followSeen();
    const { failure } = live;
    if (failure && failure !== before.failure) {
      const { channel, error } = failure;
      track("channel_unavailable", { channel, reason: error.error });
    }
    const { video: was } = before;
    const { video: is } = live;
    if (was && is) {
      if (was.muted && !is.muted) track("unmuted");
      if (!was.fullScreen && is.fullScreen) track("full_screen");
      if (!was.pictureInPicture && is.pictureInPicture) {
        track("picture_in_picture");
      }
    }
  }

  /**
   * The channel whose picture can be seen now: past the tuning screen, on
   * a page that is shown or in picture in picture. Null otherwise.
   */
  function seenNow(): ChannelNumber | null {
    if (live.channel === null || live.tuning !== null) return null;
    const shown =
      document.visibilityState === "visible" || live.video?.pictureInPicture;
    return shown ? live.channel : null;
  }

  /** Starts or ends the stretch of the channel seen, as `seenNow` changes. */
  function followSeen() {
    const channel = seenNow();
    if (seen && seen.channel !== channel) countSeen();
    if (!seen && channel !== null) seen = { channel, since: Date.now() };
  }

  /**
   * Counts the time the channel on screen was seen, as it goes off, or as
   * the page is hidden or closed: a hidden page may never come back.
   */
  function countSeen() {
    if (!seen) return;
    const { channel, since } = seen;
    seen = null;
    const seconds = Math.round((Date.now() - since) / 1000);
    if (seconds > 0) track("channel_left", { channel, seconds });
  }

  /** "Still watching?" is on screen. */
  function promptUp() {
    const { stillWatching } = live;
    return stillWatching !== null && Date.now() >= stillWatching.asksAt;
  }

  /** Keeps a change in the browser (C3, C4) and on screen. */
  function remember(change: Partial<Remembered>) {
    memory.remember(change);
    update({ remembered: { ...live.remembered, ...change } });
  }

  // --- Starting and ending ---

  function start(): () => void {
    lifetime = new AbortController();
    const { signal } = lifetime;
    reopenedWithNothingOn ||= reloadedWithNothingOn();
    if (reopenedWithNothingOn) {
      // As it was before it reloaded: nothing on, and channels to pick from.
      left = true;
      update({ open: "drawer" });
    }
    passcode = takePasscode(memory);
    // Without one there is nothing to ask the home server (A3).
    if (passcode === null) {
      update({ access: "private" });
      return end;
    }

    const made = createVideoEngine({ passcode });
    engine = made;
    // So the sound is where the viewer left it once they unmute (C4).
    made.setVolume(live.remembered.volume);
    const unsubscribe = made.state.subscribe(onVideo);
    signal.addEventListener("abort", unsubscribe);
    made.onError(onVideoError);
    update({ video: made.state.get() });

    window.addEventListener("pagehide", onPageHide, { signal });
    document.addEventListener("visibilitychange", onVisible, { signal });
    // A browser that will not start the picture by itself needs the viewer's
    // press behind the start.
    const pressed = { capture: true, signal };
    document.addEventListener("click", resume, pressed);
    document.addEventListener("keydown", resume, pressed);
    for (const kind of ["pointerdown", "click", "keydown", "wheel"]) {
      document.addEventListener(kind, touched, { ...pressed, passive: true });
    }

    siteVersionTimer = setInterval(
      () => void askSiteVersion(),
      SITE_VERSION_EVERY_MS,
    );
    void check();
    return end;
  }

  function end() {
    countSeen();
    lifetime.abort();
    endSession();
    events?.close();
    events = null;
    clearTimeout(tickTimer);
    clearTimeout(checkTimer);
    clearInterval(siteVersionTimer);
    engine?.destroy();
    engine = null;
    client = null;
    checking = null;
    refreshing = false;
    guideAsked.clear();
    asksAgain = 0;
    left = false;
    live = startingFrom(memory.remembered());
    snapshot = snapshotOf();
  }

  function onPageHide() {
    countSeen();
    if (session !== null) client?.leaveOnClose(session);
  }

  function onVisible() {
    // Hidden, what was seen counts at once, even in picture in picture: a
    // phone may throw a hidden page away without a word.
    if (document.visibilityState !== "visible") countSeen();
    followSeen();
    // A tab in the background keeps poor time.
    if (document.visibilityState === "visible") tick();
  }

  function touched() {
    touchedAt = Date.now();
  }

  function resume() {
    if (engine?.state.get().playback === "paused") engine.resume();
  }

  // --- Reaching the home server ---

  /**
   * Asks the home server for its channels, which says whether the page is
   * let in (A3), and whether the server is there at all (A4). The first
   * call, "Check now" and the offline screen's own checks are all this.
   */
  function check(): Promise<Live["access"]> {
    if (checking) return checking;
    const { signal } = lifetime;

    async function ask(): Promise<Live["access"]> {
      clearTimeout(checkTimer);
      if (!client && passcode !== null) {
        const config = await loadSiteConfig();
        if (signal.aborted) return live.access;
        if (config) {
          ({ homeServerUrl } = config);
          traceToHomeServer(homeServerUrl);
          client = createHomeServerClient({ homeServerUrl, passcode });
          update({ contactName: config.contactName });
          noteSiteVersion(config.siteVersion);
        }
      } else {
        void askSiteVersion();
      }
      const outcome = await (client?.channels({ signal }) ?? unreachable);
      if (signal.aborted) return live.access;

      if (outcome.ok) enter(outcome.value.channels);
      else if (outcome.failure.kind === "private") shut("private");
      // A server that answers and cannot list its channels is no use either.
      else shut("offline");
      return live.access;
    }

    const pending = ask();
    checking = pending;
    void pending.finally(() => {
      if (checking === pending) checking = null;
    });
    return pending;
  }

  /** The home server let the page in. */
  function enter(channels: ChannelNowNext[]) {
    const arrived = live.access !== "granted";
    channelsAt = Date.now();
    update({ access: "granted", channels });
    events ??=
      client?.events({
        onViewers: (viewers) => update({ viewers }),
        onAvailability: (availability) => update({ availability }),
        onConnection(connected) {
          // While a channel is on, its picture and its heartbeat say more
          // about the server than this stream does.
          if (!connected && session === null && !asking) void check();
        },
      }) ?? null;
    if (!arrived) return;
    // Applied: from here the page is like any other.
    reopenedWithNothingOn = false;
    tick();
    if (left) return;

    // The last channel watched, or the first in the list (A1).
    const { lastChannel } = live.remembered;
    const first = channels.some(({ number }) => number === lastChannel)
      ? lastChannel
      : channels[0]?.number;
    if (first != null) tune(first);
  }

  /** The home server refused the passcode, or cannot be reached. */
  function shut(access: "private" | "offline") {
    halt();
    events?.close();
    events = null;
    on = null;
    update({
      ...NOTHING_ON,
      access,
      lastCheckedAt: Date.now(),
      open: null,
      viewers: {},
      availability: { anyChannel: true },
    });
    if (access === "offline") {
      checkTimer = setTimeout(() => void check(), CHECK_AGAIN_MS);
    }
  }

  async function refreshChannels() {
    if (!client || refreshing) return;
    const { signal } = lifetime;
    refreshing = true;
    const outcome = await client.channels({ signal });
    if (signal.aborted) return;
    refreshing = false;
    // Kept as they are on a failure, and asked for again in a while.
    channelsAt = Date.now();
    if (live.access !== "granted") return;
    if (outcome.ok) update({ channels: outcome.value.channels });
    else if (outcome.failure.kind === "private") shut("private");
  }

  /** Asks for the day the guide is on, unless a recent answer is held. */
  async function wantGuide() {
    if (!client || live.access !== "granted" || live.open !== "guide") return;
    const { signal } = lifetime;
    const day = live.guideDay;
    const window = guideWindow(live.now, day);
    const key = guideKey(window);
    const held = live.guide[day];
    const fresh =
      held?.key === key && live.now - held.fetchedAt < GUIDE_GOOD_FOR_MS;
    // Asked for and not answered, or refused a moment ago.
    const lately =
      live.now - (guideAsked.get(key) ?? -Infinity) < ASK_AT_MOST_EVERY_MS;
    if (fresh || lately) return;

    guideAsked.set(key, live.now);
    const outcome = await client.guide(window, { signal });
    if (signal.aborted) return;
    if (outcome.ok) {
      guideAsked.delete(key);
      const answered = { key, fetchedAt: Date.now(), window: outcome.value };
      update({ guide: { ...live.guide, [day]: answered } });
    } else if (outcome.failure.kind === "private") {
      shut("private");
    }
  }

  // --- A newer site ---

  /** Reads `/config` again for the version of the site that is out now. */
  async function askSiteVersion() {
    // Found already: the page only waits to be quiet.
    if (newerSite) return;
    const { signal } = lifetime;
    const config = await loadSiteConfig();
    // One that cannot be read leaves the page as it is.
    if (!signal.aborted && config) noteSiteVersion(config.siteVersion);
  }

  function noteSiteVersion(version: string | undefined) {
    if (!shouldReloadFor(version)) return;
    newerSite = version;
    reloadWhenQuiet();
  }

  /**
   * Loading the page again takes nothing from the viewer: the offline and
   * private screens, and a page whose channel stopped or was stopped. Not
   * while anything plays or is on its way, nor while a channel that could
   * not be had says so, nor under a menu the viewer is using. The tick wakes
   * it once they leave the menu alone.
   */
  function quiet() {
    if (live.access === "starting") return false;
    if (live.access !== "granted") return true;
    if (live.channel !== null || live.tuning !== null) return false;
    if (live.failure !== null) return false;
    return live.open === null || Date.now() - touchedAt >= LEFT_ALONE_MS;
  }

  /** Reloads for a newer site, once the page is quiet. */
  function reloadWhenQuiet() {
    if (!newerSite || !quiet()) return;
    const { signal } = lifetime;
    // Once whatever made it quiet has finished: picking a channel can pass
    // through nothing on on its way to asking for the next.
    queueMicrotask(() => {
      if (signal.aborted || !newerSite || !quiet()) return;
      const siteVersion = newerSite;
      newerSite = null;
      // A page let in, or one the viewer stopped, comes back with nothing
      // on, rather than starting the last channel as a new page does. One
      // shut out before that starts it once back.
      reloadSite({ nothingOn: live.access === "granted" || left, siteVersion });
    });
  }

  // --- Watching a channel ---

  function tune(channel: ChannelNumber) {
    if (live.access !== "granted") return;
    // Choosing is interaction (T6), and the heartbeat does not count it
    // while "Still watching?" is up. So it answers the prompt as "Keep
    // watching" does, whether or not the channel can be had. By the
    // heartbeat's clock, not the last drawing's.
    const { stillWatching } = live;
    if (stillWatching && Date.now() >= stillWatching.asksAt) {
      // Unless it ran out before its tick came: the home server has let go,
      // so the pick starts afresh.
      if (Date.now() >= stillWatching.stopsAt) leave("unanswered");
      else actions.keepWatching();
    }
    if (channel === live.tuning) return;
    asksAgain = 0;
    left = false;
    if (channel !== live.channel) return void watch(channel);
    // It is the channel that is on, so there is nothing to ask for.
    if (live.tuning === null) return update({ open: null, failure: null });
    // On the way to another channel, with the session this one stopped under
    // gone: it has to be asked for like any other.
    if (!heartbeat) return void watch(channel);
    // Otherwise the other is called off, and this one shown again.
    callOff();
    update({ tuning: channel, failure: null, open: null });
    show();
  }

  /**
   * Calls off whatever is on its way to the screen: a request not answered,
   * a picture not yet moving, another try in a moment.
   */
  function callOff() {
    asking?.abort();
    asking = null;
    arriving = settling = false;
    clearTimeout(againTimer);
    againTimer = undefined;
    clearTimeout(revealTimer);
    clearTimeout(settleTimer);
    steadySince = null;
  }

  /**
   * Stops everything a channel has running on this page. Whether the home
   * server still has the session is the caller's to deal with.
   */
  function halt() {
    callOff();
    heartbeat?.stop();
    heartbeat = null;
    engine?.stop();
  }

  /** @param retry Only when the page asks again by itself (T6). */
  async function watch(channel: ChannelNumber, retry?: WatchRequest["retry"]) {
    if (!client) return;
    callOff();
    const mine = (asking = new AbortController());
    // Quiet at once, as a television is. The session stays on the channel it
    // was on until the new one is ready, so the heartbeat carries on.
    engine?.stop();
    update({
      tuning: channel,
      failure: null,
      open: null,
      // So the picture settles in alone when it comes (D4).
      controls: "hidden",
    });

    const outcome = await client.watch(
      session === null
        ? { channel, retry }
        : { channel, sessionId: session, retry },
      { signal: mine.signal },
    );
    if (mine.signal.aborted) return;
    if (outcome.ok) {
      asking = null;
      // The server started the idle time again, and the next heartbeat
      // says when it ends.
      if (!retry && live.stillWatching) update({ stillWatching: null });
      return arrive(outcome.value);
    }
    const { failure } = outcome;
    if (failure.kind === "aborted") return;
    if (failure.kind === "private") return shut("private");
    let error: Refusal = { error: "tune_failed" };
    if (failure.kind === "refused") {
      ({ error } = failure);
    } else {
      // One request with no answer is not the home server gone. It is asked,
      // which shuts the page, and calls this off, if it has.
      await check();
      if (mine.signal.aborted) return;
    }
    asking = null;
    refuse(channel, error);
  }

  /** The home server has the channel ready. */
  function arrive(answer: WatchResponse) {
    if (!client) return;
    on = { answer, at: Date.now() };
    if (session !== answer.sessionId || !heartbeat) {
      heartbeat?.stop();
      session = answer.sessionId;
      heartbeat = startHeartbeat({
        client,
        sessionId: session,
        intervalMs: answer.heartbeatIntervalMs,
        onAnswer: onHeartbeat,
        onSessionEnded,
        onFailure(failure) {
          // Any other failure: the picture says if the server has gone.
          if (failure.kind === "private") shut("private");
        },
      });
      if (keptWatching) heartbeat.keepWatching();
    }
    keptWatching = false;
    if (live.remembered.lastChannel !== answer.channel) {
      remember({ lastChannel: answer.channel });
    }
    // The tuning screen stays until the picture moves.
    update({ channel: answer.channel, tuning: answer.channel });
    show();
  }

  /** Loads the channel that is on. `reveal` follows when its picture moves. */
  function show() {
    if (!on || !engine) return;
    const { answer, at } = on;
    // Both before loading, which can fail there and then.
    arriving = true;
    revealTimer = setTimeout(reveal, PICTURE_WAIT_MS);
    engine.load({
      url: homeServerUrl + answer.playlistPath,
      // The answer may be an old one, loaded again.
      serverTime: answer.serverTime + (Date.now() - at),
      targetDelayMs: answer.targetDelayMs,
    });
  }

  /** The picture is moving, or has had long enough: the tuning screen goes. */
  function reveal() {
    if (!arriving) return;
    arriving = false;
    clearTimeout(revealTimer);
    // Back under a prompt after a channel that could not be tuned: there
    // was no tuning screen to hand over from.
    if (live.tuning === null) return;

    settling = true;
    update({ tuning: null });
    // Once the picture has settled, the controls say what is on.
    settleTimer = setTimeout(() => {
      settling = false;
      update({ controls: "shown" });
    }, HANDOFF.picture.duration);
  }

  /** The channel asked for cannot be watched: the prompt says so. */
  function refuse(channel: ChannelNumber, refusal: Refusal) {
    // The list the viewer chose from is out of date.
    if (refusal.error === "unknown_channel") void refreshChannels();
    const error = tuneFailureOf(refusal);
    // Nothing was on, or what was on had stopped and was being asked for
    // again: there is no picture to go back to.
    if (!heartbeat) return giveUp(channel, error);
    update({ tuning: null, failure: { channel, error }, controls: "shown" });
    // The session never moved, so what was on comes back under the prompt.
    show();
  }

  /** A channel cannot be had and nothing else is on: the prompt is all there is. */
  function giveUp(channel: ChannelNumber, error: TuneFailure) {
    endSession();
    update({ ...NOTHING_ON, failure: { channel, error } });
  }

  /**
   * "Stop", or "Still watching?" went unanswered: nothing is on (T6). How
   * the prompt was answered is counted, if it was up.
   */
  function leave(answer: "stopped" | "unanswered") {
    if (promptUp()) track("still_watching", { answer });
    left = true;
    endSession();
    update({
      ...NOTHING_ON,
      // What the viewer can do next is pick a channel.
      open: "drawer",
      drawerTab: tabToOpenOn(live.remembered),
    });
  }

  /** Lets go of the channel, and tells the home server. */
  function endSession() {
    halt();
    if (session !== null) void client?.leave({ sessionId: session });
    session = null;
    on = null;
  }

  // --- When the picture stops by itself ---

  function onVideo() {
    if (!engine) return;
    const video = engine.state.get();
    update({ video });
    if (video.playback === "playing") steadySince ??= Date.now();
    // A picture the browser is holding is the viewer's to start, so it is
    // shown too.
    if (video.playback === "playing" || video.playback === "paused") reveal();
  }

  function onVideoError({ kind }: VideoError) {
    if (kind === "unauthorized") return shut("private");
    // Asked first whether it is there at all: that answers sooner than a
    // watch request does.
    if (kind === "unreachable") restart(0, true);
    else restart(ASK_AGAIN_AFTER_MS);
  }

  function onSessionEnded(why: "idle" | "lost") {
    // What the viewer did that the lost session never heard of still counts
    // (T6): `restart` cannot ask a heartbeat that is gone.
    if (why === "lost" && heartbeat?.unreported()) keptWatching = true;
    heartbeat = null;
    session = null;
    if (why === "idle") leave("unanswered");
    else restart(0);
  }

  /**
   * Asks again for a channel whose picture or session ended by itself. Not
   * for ever: nothing on the home server stops a channel that keeps ending
   * from being asked for again.
   */
  function restart(afterMs: number, checkFirst = false) {
    const channel = live.tuning ?? live.channel;
    // A request that is on its way already answers for this.
    const underWay = () => asking !== null || againTimer !== undefined;
    if (live.access !== "granted" || channel === null || underWay()) return;
    // The server may have stopped it for idle, and the page cannot tell, so
    // it does not ask again (T6).
    if (heartbeat?.inTheDark()) return leave("unanswered");

    // A picture that played a good while had not stopped straight away.
    const steady =
      steadySince !== null && Date.now() - steadySince >= STEADY_AFTER_MS;
    if (steady) asksAgain = 0;
    if (asksAgain >= ASKS_AGAIN) {
      return giveUp(channel, { error: "tune_failed" });
    }
    asksAgain += 1;
    // What the viewer did that the server has not heard of still counts
    // (T6), and so does what they do until a heartbeat runs again: the
    // first heartbeat of the channel asked for reports it at once, as it
    // does "Keep watching".
    if (heartbeat?.unreported()) keptWatching = true;
    const noticing = new AbortController();
    lifetime.signal.addEventListener("abort", () => noticing.abort(), {
      signal: noticing.signal,
    });
    onInteraction(
      () => {
        // Answered or called off, it is the heartbeat's to report again.
        if (!heartbeat && underWay()) keptWatching = true;
        noticing.abort();
      },
      () => live.stillWatching?.asksAt ?? Infinity,
      noticing.signal,
    );
    // The session may be gone. A watch request starts another if so.
    halt();
    // "Still watching?" stays: asking again is not the viewer's doing.
    update({ tuning: channel, failure: null, controls: "hidden" });

    const mine = setTimeout(() => {
      void (async () => {
        const there = !checkFirst || (await check()) === "granted";
        // Called off while it waited, by the viewer or by the check itself.
        if (there && againTimer === mine) void watch(channel, retryOf(live));
      })();
    }, afterMs);
    againTimer = mine;
  }

  // --- The clock, and "Still watching?" ---

  function onHeartbeat(
    answer: HeartbeatResponse,
    timing: ClockTiming,
    stillWatching: StillWatching | null,
  ) {
    engine?.setClock(answer, timing);
    // Null while the moments stand as they were: the prompt cannot waver
    // once it is up, and an answer that left before "Keep watching" does not
    // bring it back. Otherwise draws them, and wakes at each.
    if (stillWatching) tick({ stillWatching });
  }

  /**
   * Moves the wall clock on and does what has come due. It wakes itself
   * every `TICK_MS` on the dot, so a clock on screen turns over on the
   * minute, and at the two moments of "Still watching?".
   */
  function tick(change: Partial<Live> = {}) {
    clearTimeout(tickTimer);
    // The other screens show no clock, so it rests until `enter`.
    if (live.access !== "granted") return;
    update(change);
    const { now, stillWatching } = live;
    // Nobody answered. The home server lets go at this moment too.
    if (stillWatching && now >= stillWatching.stopsAt) leave("unanswered");
    if (now >= channelsStaleAt(live.channels, channelsAt)) {
      void refreshChannels();
    }
    // The half hour the guide starts from may have turned over.
    void wantGuide();

    let wait = TICK_MS - (now % TICK_MS);
    for (const moment of Object.values(live.stillWatching ?? {})) {
      if (moment > now) wait = Math.min(wait, moment - now);
    }
    tickTimer = setTimeout(tick, wait);
  }

  return {
    get: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start,
  };
}

/** What a request answers when there is no home server address to send it to. */
const unreachable = { ok: false, failure: { kind: "offline" } } as const;

/**
 * The page a friend uses, as live state. It opens on the last channel
 * watched (A1), keeps what is on screen in step with the home server, and
 * does what the screens ask. The page that calls it puts `<Picture>` in the
 * screen's `video` slot and passes the rest to `PlayerScreen`.
 *
 * It is one page's whole connection to the home server, so a page calls it
 * once.
 */
export function usePlayer(): Player {
  const [player] = useState(createPlayer);
  useEffect(() => player.start(), [player]);
  const snapshot = useSyncExternalStore(player.subscribe, player.get);
  // Analytics loads Google's script, so it waits until tuning is over: the
  // first picture is on, or the page has settled on a screen without one.
  // By then the passcode is out of the address bar (`takePasscode`).
  const { state } = snapshot;
  const settled =
    state !== null && !(state.access === "granted" && state.tuning !== null);
  useEffect(() => {
    if (settled) startAnalytics();
  }, [settled]);
  return snapshot;
}
