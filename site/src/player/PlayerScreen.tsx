import type {
  Availability,
  ChannelNowNext,
  ChannelNumber,
  DrawerTab,
  GuideResponse,
  Remembered,
  SiteConfig,
  StillWatching as Asking,
  StreamTracks,
  Timestamp,
  TuneFailure,
  ViewerCounts,
} from "@discord-tv/shared";
import type { ReactNode } from "react";
import {
  ChannelDrawer,
  type ChannelDrawerProps,
} from "../channels/ChannelDrawer";
import { GuideSheet, type GuideSheetProps } from "../guide/GuideSheet";
import { CaptionsAudio, type CaptionsAudioProps } from "../menus/CaptionsAudio";
import { Watching } from "../menus/Watching";
import { PhoneScreen } from "../phone/PhoneScreen";
import { ChannelUnavailable } from "../prompts/ChannelUnavailable";
import { NumberEntry } from "../prompts/NumberEntry";
import { Shortcuts } from "../prompts/Shortcuts";
import { StillWatching } from "../prompts/StillWatching";
import { Handoff } from "../states/Handoff";
import { NoSignal } from "../states/NoSignal";
import { Offline } from "../states/Offline";
import { Private } from "../states/Private";
import { TuneFailed } from "../states/TuneFailed";
import { Tuning, type TuningProps } from "../states/Tuning";
import { CaptionLayer } from "../video/captionLayer";
import {
  PlayerChrome,
  type PlayerChromeProps,
  PlayerShades,
} from "./PlayerChrome";
import styles from "./PlayerScreen.module.css";
import type { PresentationState } from "./presentation";
import { Stopped } from "./Stopped";
import { useCaptionLayer } from "./useCaptionLayer";

/** Which arrangement of the screen is drawn. `App.tsx` holds the rule. */
export type Layout = "desktop" | "phonePortrait" | "phoneLandscape";
export type PhoneLayout = Exclude<Layout, "desktop">;

/** The panels and menus the viewer opens. One is open at a time. */
export type Panel =
  "drawer" | "guide" | "captions-audio" | "watching" | "shortcuts";

export type Controls = "shown" | "hidden";

/** The home server let the page in. */
interface GrantedState {
  access: "granted";
  /** The wall clock. */
  now: Timestamp;
  /** Every channel, in the order they are listed. */
  channels: ChannelNowNext[];
  viewers: ViewerCounts;
  availability: Availability;
  remembered: Pick<Remembered, "volume" | "favorites">;

  /** The channel on screen. Null while there is no picture yet. */
  picture: {
    channel: ChannelNumber;
    tracks: StreamTracks;
    /** Null when captions are off. */
    captionTrack: string | null;
    audioTrack: string;
  } | null;
  /** The channel being tuned, while the page waits for its picture. */
  tuning: ChannelNumber | null;
  /** The channel that could not be tuned, and what the server answered. */
  failure: { channel: ChannelNumber; error: TuneFailure } | null;

  muted: boolean;
  controls: Controls;
  open:
    | { panel: Exclude<Panel, "guide"> }
    | {
        panel: "guide";
        /** 0 is today, 1 is tomorrow. */
        day: number;
        window: GuideResponse;
      }
    | null;
  drawerTab: DrawerTab;
  /**
   * What the last heartbeat answered, on the same clock as `now`. "Still
   * watching?" shows once `now` has reached its `asksAt`.
   */
  stillWatching: Asking | null;
  /** The digits typed so far, while a channel number is being entered. */
  numberEntry: string | null;
}

/**
 * Everything a page holds at one moment, enough to draw one screen. Every
 * fixture scene is one, and the live pages build one from the home server's
 * answers (ticket 32).
 */
export type ScreenState =
  | GrantedState
  /** The home server refused the passcode. */
  | { access: "private" }
  /** The home server did not answer. */
  | {
      access: "offline";
      config: Pick<SiteConfig, "contactName">;
      /** When the page last tried. */
      lastCheckedAt: Timestamp;
    };

/**
 * Everything the viewer can ask for from a screen. A screen component calls
 * these and does nothing else: the page decides what happens (ticket 32).
 */
export interface PlayerActions {
  /** Watch a channel. "Try 9.1 again" is this too. */
  tune: (channel: ChannelNumber) => void;
  /** "Stay on 7.1": put a failed tune away and keep the channel that is on. */
  stay: () => void;

  setMuted: (muted: boolean) => void;
  /** From 0 to 1. */
  setVolume: (volume: number) => void;
  /** Starts a picture that is stopped and waits for the viewer. */
  play: () => void;
  togglePictureInPicture: () => void;
  toggleFullScreen: () => void;
  /** The chrome asks to hide once the viewer is still, and to come back. */
  setControls: (controls: Controls) => void;

  /** Opens a panel or menu in place of whatever is open. */
  open: (panel: Panel) => void;
  /** Closes whatever is open. */
  close: () => void;
  setDrawerTab: (tab: DrawerTab) => void;
  /** Adds the channel to the viewer's favorites, or takes it out. */
  toggleFavorite: (channel: ChannelNumber) => void;
  /** Which day the guide shows: 0 is today, 1 is tomorrow. */
  setGuideDay: (day: number) => void;
  /** Null turns captions off. */
  setCaptionTrack: (id: string | null) => void;
  setAudioTrack: (id: string) => void;

  /** The answers to "Still watching?". */
  keepWatching: () => void;
  stop: () => void;
  /** "Check now" on the offline screen. */
  checkNow: () => void;
}

export interface PlayerScreenProps {
  layout: Layout;
  /** True on a touch screen, where the invitation reads "Tap to unmute". */
  touch: boolean;
  state: ScreenState;
  actions: PlayerActions;
  /**
   * The slot for the picture: the video element and whatever the engine
   * draws over it, such as captions. It sizes itself to fill the box it is
   * put in, which is a different box in each layout. Where the picture
   * fills the screen, its captions are drawn in a `CaptionLayer` over the
   * shades instead, and move up above the controls while they show.
   */
  video: ReactNode;
  /** Left out, the picture is in the page and both controls are offered. */
  presentation?: PresentationState;
  /** The chrome's `canSetVolume`. */
  canSetVolume?: boolean;
  /**
   * True while the picture is stopped and waits for the viewer to start it,
   * as after closing its picture in picture window. Left out, it plays.
   */
  paused?: boolean;
}

/**
 * The frame every screen plugs into. It is pure: it turns the state into the
 * props of each screen component and decides which of them show. It never
 * fetches, stores or keeps time.
 *
 * The screen components are filled by tickets 19 to 26, which never edit this
 * file. From the back to the front it draws the picture, the chrome's shades,
 * the captions, the drawer and the guide, the chrome, the menus, the full
 * page states, and the prompts. A state or prompt that fills the page keeps
 * the keyboard to itself, as the overlays in `ui/` do.
 */
export function PlayerScreen({ state, ...rest }: PlayerScreenProps) {
  const { layout, actions } = rest;
  if (state.access === "granted") return <Granted state={state} {...rest} />;
  return (
    <Screen layout={layout} bare={false}>
      {state.access === "private" ? (
        <Private />
      ) : (
        <Offline
          contactName={state.config.contactName}
          lastCheckedAt={state.lastCheckedAt}
          actions={actions}
        />
      )}
    </Screen>
  );
}

/**
 * A prompt the viewer has to answer is up: a failure, or "Still watching?"
 * once it is asked. It takes its own keys, so the shortcuts wait for it.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the keyboard's too
export function mustAnswer(state: GrantedState): boolean {
  return state.failure !== null || askingNow(state) !== null;
}

/** "Still watching?" once `now` has reached the time to ask it. */
function askingNow({ stillWatching, now }: GrantedState): Asking | null {
  return stillWatching && now >= stillWatching.asksAt ? stillWatching : null;
}

/**
 * The box every screen is drawn in. While it is `bare` the mouse pointer is
 * hidden over it: on a desktop, with the controls hidden and no panel,
 * prompt or full page state showing.
 */
function Screen({
  layout,
  bare,
  children,
}: {
  layout: Layout;
  bare: boolean;
  children: ReactNode;
}) {
  // The whole screen is the page's main content, so a screen reader can
  // jump to it and nothing on it is left outside a landmark.
  return (
    <main
      className={styles.screen}
      data-layout={layout}
      data-pointer={bare ? "hidden" : undefined}
    >
      {children}
    </main>
  );
}

function Granted({
  layout,
  touch,
  state,
  actions,
  video,
  presentation,
  canSetVolume,
  paused = false,
}: PlayerScreenProps & { state: GrantedState }) {
  const { channels, viewers, picture, failure, now } = state;
  const find = (number: ChannelNumber | null): ChannelNowNext | null =>
    channels.find((channel) => channel.number === number) ?? null;

  const current = picture?.channel ?? null;
  // The chrome is only told of a panel that is drawn. The menu of tracks
  // needs a picture, and the phone has no who is watching menu (D15).
  const asked = state.open?.panel ?? null;
  const panel =
    (asked === "captions-audio" && !picture) ||
    (asked === "watching" && layout !== "desktop")
      ? null
      : asked;
  const station = find(state.tuning);
  const tuning: TuningProps["tuning"] =
    state.tuning === null
      ? null
      : {
          number: state.tuning,
          name: station?.name ?? null,
          title: station?.now?.title ?? null,
        };
  const asking = askingNow(state);
  // Stopped is said of the picture on screen. While another is on its way,
  // or a prompt has to be answered first, that is what the viewer is shown.
  const stopped =
    paused &&
    picture !== null &&
    tuning === null &&
    state.numberEntry === null &&
    !mustAnswer(state);

  const { layer, placeLayer, placeBottom, style } = useCaptionLayer();
  // Over the shades, which would darken the words, and under the rest. It
  // goes with the picture while the page waits for another. A stopped
  // picture's button would lie over the words, so they wait for it too.
  const captionLayer = (
    <div
      ref={placeLayer}
      className={styles.captions}
      style={style}
      hidden={tuning !== null || stopped}
    />
  );

  const chrome: PlayerChromeProps = {
    channel: find(current),
    now,
    watching: Object.values(viewers).reduce((sum, count) => sum + count, 0),
    muted: state.muted,
    volume: state.remembered.volume,
    canSetVolume,
    touch,
    controls: state.controls,
    open: panel,
    presentation,
    paused: stopped,
    placeBottom,
    actions,
  };
  const drawer: ChannelDrawerProps = {
    open: panel === "drawer",
    channels,
    current,
    viewers,
    availability: state.availability,
    favorites: state.remembered.favorites,
    tab: state.drawerTab,
    actions,
  };
  const guide: GuideSheetProps = {
    guide: state.open?.panel === "guide" ? state.open : null,
    channels,
    current,
    now,
    actions,
  };
  // The menu lists what the picture carries, so without one there is no menu.
  const captionsAudio: CaptionsAudioProps | null = picture && {
    open: panel === "captions-audio",
    tracks: picture.tracks,
    captionTrack: picture.captionTrack,
    audioTrack: picture.audioTrack,
    actions,
  };
  const handoff = (
    <Handoff tuning={tuning !== null} failed={failure !== null}>
      {video}
    </Handoff>
  );

  const bare =
    layout === "desktop" &&
    state.controls === "hidden" &&
    !stopped &&
    panel === null &&
    tuning === null &&
    !mustAnswer(state) &&
    state.numberEntry === null;

  return (
    <Screen layout={layout} bare={bare}>
      <CaptionLayer value={layer}>
        {layout === "desktop" ? (
          <>
            <div className={styles.picture}>{handoff}</div>
            <PlayerShades
              channel={chrome.channel}
              controls={chrome.controls}
              open={chrome.open}
            />
            {captionLayer}
            {/* Over the shades, which would grey its button. */}
            {stopped && (
              <Stopped size="lg" over={panel} onPlay={actions.play} />
            )}
            <ChannelDrawer {...drawer} />
            <GuideSheet {...guide} />
            <PlayerChrome {...chrome} />
            {captionsAudio && <CaptionsAudio {...captionsAudio} />}
            <Watching
              open={panel === "watching"}
              channels={channels}
              viewers={viewers}
              current={current}
              actions={actions}
            />
          </>
        ) : (
          <PhoneScreen
            layout={layout}
            picture={handoff}
            chrome={chrome}
            drawer={drawer}
            guide={guide}
            captionsAudio={captionsAudio}
            captionLayer={captionLayer}
          />
        )}
      </CaptionLayer>

      <Tuning tuning={tuning} />
      <NoSignal
        channel={failure?.error.error === "no_signal" ? failure.channel : null}
        stayOn={current}
        actions={actions}
      />
      <TuneFailed
        channel={
          failure?.error.error === "tune_failed" ? failure.channel : null
        }
        stayOn={current}
        actions={actions}
      />

      <ChannelUnavailable
        failure={
          failure?.error.error === "all_tuners_busy"
            ? { channel: failure.channel, joinable: failure.error.joinable }
            : null
        }
        channels={channels}
        viewers={viewers}
        current={current}
        actions={actions}
      />
      <StillWatching asking={asking} now={now} actions={actions} />
      <Shortcuts
        open={panel === "shortcuts"}
        actions={actions}
        canSetVolume={canSetVolume}
      />
      <NumberEntry digits={state.numberEntry} />
    </Screen>
  );
}
