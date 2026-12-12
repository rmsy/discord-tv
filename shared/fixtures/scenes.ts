// One scene for every screen in design/, and for every state the design does
// not draw. The scene gallery (ticket 9) renders each of them.
import type { Remembered } from "../index";
import {
  designChannels,
  designGuide,
  fullChannels,
  fullGuide,
} from "./lineups";
import {
  heartbeatResponses,
  joinableWhenBusy,
  siteConfig,
  streamTracks,
  tuneFailures,
  viewers,
  viewersWhenBusy,
} from "./payloads";
import type { GrantedScene, Scene } from "./scene";
import { NOW } from "./schedule";

const remembered: Remembered = {
  lastChannel: "7.1",
  volume: 0.7,
  favorites: ["5.1", "7.1", "11.1"],
  drawerTab: "all",
};

const picture: NonNullable<GrantedScene["picture"]> = {
  channel: "7.1",
  tracks: streamTracks.several,
  captionTrack: null,
  audioTrack: "audio-1",
  captionLine: null,
};

/** The same picture with captions on, and a line of them on screen. */
const captioned: NonNullable<GrantedScene["picture"]> = {
  ...picture,
  captionTrack: "cc1",
  captionLine: "and he takes it all the way to the forty",
};

/** Channel 7.1 playing with sound, controls showing, nothing open. */
const playing: GrantedScene = {
  title: "Player, controls showing",
  design: ["Main.dc.html"],
  now: NOW,
  config: siteConfig,
  remembered,
  access: "granted",
  channels: designChannels.channels,
  viewers,
  availability: { anyChannel: true },
  picture,
  tuning: null,
  failure: null,
  muted: false,
  controls: "shown",
  open: null,
  drawerTab: "all",
  stillWatching: heartbeatResponses.watching.stillWatching,
  numberEntry: null,
};

/** The playing scene with some things changed. */
const scene = (
  title: string,
  design: string[],
  changes: Partial<GrantedScene>,
): GrantedScene => ({ ...playing, title, design, ...changes });

const allBusy: Partial<GrantedScene> = {
  viewers: viewersWhenBusy,
  availability: { anyChannel: false, joinable: joinableWhenBusy },
};

/** Nothing remembered, nobody watching and no picture yet. */
const firstVisit: Partial<GrantedScene> = {
  remembered: { lastChannel: null, volume: 1, favorites: [], drawerTab: null },
  viewers: {},
  picture: null,
  muted: true,
  stillWatching: null,
};

const fullLineup: Partial<GrantedScene> = {
  channels: fullChannels.channels,
  viewers: { "5.1": 2, "11.1": 1, "13.1": 2 },
  remembered: {
    ...remembered,
    lastChannel: "5.1",
    // 55.12 has no guide data, so its row has no titles.
    favorites: ["5.1", "8.8", "13.1", "55.12"],
  },
  picture: { ...picture, channel: "5.1" },
};

export const scenes = {
  playing,
  muted: scene(
    "Start muted, the quiet pill",
    ["Muted-A.dc.html", "Phone-player.dc.html", "Phone-landscape.dc.html"],
    {
      muted: true,
      // No tab remembered, so the list opens on Favorites (D13).
      remembered: { ...remembered, drawerTab: null },
      drawerTab: "favorites",
    },
  ),
  idleCaptions: scene(
    "Controls hidden, with captions",
    ["Player-idle.dc.html"],
    {
      controls: "hidden",
      picture: captioned,
    },
  ),
  captionsWithControls: scene("Controls showing, with captions", [], {
    picture: captioned,
  }),

  drawerAll: scene(
    "Channel drawer, all channels",
    ["Channels-drawer.dc.html"],
    {
      open: { panel: "drawer" },
    },
  ),
  drawerFavorites: scene("Channel drawer, favorites", [], {
    open: { panel: "drawer" },
    drawerTab: "favorites",
    remembered: { ...remembered, drawerTab: "favorites" },
  }),
  drawerEmptyFavorites: scene("Channel drawer, no favorites yet", [], {
    open: { panel: "drawer" },
    drawerTab: "favorites",
    remembered: { ...remembered, favorites: [], drawerTab: "favorites" },
  }),
  drawerUnavailable: scene("Channel drawer, unavailable rows", [], {
    ...allBusy,
    open: { panel: "drawer" },
  }),

  guideToday: scene(
    "Guide peek sheet, today",
    ["Guide-peek.dc.html", "Phone-guide.dc.html"],
    { open: { panel: "guide", day: 0, window: designGuide.today } },
  ),
  guideTomorrow: scene("Guide peek sheet, tomorrow", [], {
    open: { panel: "guide", day: 1, window: designGuide.tomorrow },
  }),
  guideTomorrowCutShort: scene("Guide peek sheet, a day-old guide", [], {
    open: { panel: "guide", day: 1, window: designGuide.tomorrowCutShort },
  }),

  captionsAudio: scene(
    "Captions and audio menu",
    ["Menu-captions-audio.dc.html", "Phone-menu.dc.html"],
    {
      open: { panel: "captions-audio" },
      picture: { ...picture, captionTrack: "cc1" },
    },
  ),
  captionsAudioNoCaptions: scene("Captions and audio menu, no captions", [], {
    open: { panel: "captions-audio" },
    picture: { ...picture, tracks: streamTracks.noCaptions },
  }),
  captionsAudioOneAudioTrack: scene(
    "Captions and audio menu, one audio track",
    [],
    {
      open: { panel: "captions-audio" },
      picture: { ...picture, tracks: streamTracks.oneAudioTrack },
    },
  ),
  captionsAudioEveryLabel: scene(
    "Captions and audio menu, every audio label",
    [],
    {
      open: { panel: "captions-audio" },
      picture: { ...picture, tracks: streamTracks.everyAudioLabel },
    },
  ),

  watching: scene("Who is watching", ["Menu-watching.dc.html"], {
    open: { panel: "watching" },
  }),
  watchingAlone: scene("Who is watching, only the viewer", [], {
    open: { panel: "watching" },
    viewers: { "7.1": 1 },
  }),

  stillWatching: scene("Still watching?", ["Prompt-still-watching.dc.html"], {
    stillWatching: heartbeatResponses.asked.stillWatching,
  }),
  channelUnavailable: scene(
    "Channel unavailable",
    ["Prompt-channels-busy.dc.html"],
    {
      ...allBusy,
      failure: { channel: "9.1", error: tuneFailures.allTunersBusy },
    },
  ),
  shortcuts: scene("Keyboard shortcuts", ["Prompt-shortcuts.dc.html"], {
    open: { panel: "shortcuts" },
  }),
  numberEntry: scene("Channel number entry", [], { numberEntry: "20" }),

  tuning: scene("Tuning and handoff 4b", ["State-tuning-4b.dc.html"], {
    tuning: "9.1",
  }),
  noSignal: scene("No signal", [], {
    failure: { channel: "9.1", error: tuneFailures.noSignal },
  }),
  tuneFailed: scene("Failed tune", [], {
    failure: { channel: "9.1", error: tuneFailures.tuneFailed },
  }),
  tuneFailedNothingToStayOn: scene(
    "Failed tune, with no channel to stay on",
    [],
    {
      ...firstVisit,
      failure: { channel: "5.1", error: tuneFailures.tuneFailed },
    },
  ),
  firstVisit: scene("First visit, no last channel", [], {
    ...firstVisit,
    // With nothing remembered, the page tunes the first channel listed.
    tuning: "5.1",
  }),

  private: {
    title: "Private",
    design: ["State-unauthorized.dc.html"],
    now: NOW,
    config: siteConfig,
    remembered,
    access: "private",
  },
  offline: {
    title: "Server offline",
    design: ["State-offline.dc.html"],
    now: NOW,
    config: siteConfig,
    remembered,
    access: "offline",
    lastCheckedAt: NOW,
  },

  fullLineupDrawer: scene("Channel drawer, the full lineup", [], {
    ...fullLineup,
    open: { panel: "drawer" },
  }),
  fullLineupGuide: scene("Guide peek sheet, the full lineup", [], {
    ...fullLineup,
    open: { panel: "guide", day: 0, window: fullGuide.today },
  }),
  fullLineupGuideTomorrow: scene(
    "Guide peek sheet, the full lineup tomorrow",
    [],
    {
      ...fullLineup,
      open: { panel: "guide", day: 1, window: fullGuide.tomorrow },
    },
  ),
  fullLineupCaptionsAudio: scene(
    "Captions and audio menu, a channel with no guide data",
    [],
    {
      ...fullLineup,
      open: { panel: "captions-audio" },
      picture: { ...picture, channel: "55.12", captionTrack: "cc1" },
    },
  ),
} satisfies Record<string, Scene>;
