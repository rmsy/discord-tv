import type { ChannelNowNext, Programme, Timestamp } from "@discord-tv/shared";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";
import { GUIDE_SHEET_ID } from "../guide/GuideSheet";
import { captionsAudioId } from "../menus/CaptionsAudio";
import { WATCHING_MENU_ID } from "../menus/Watching";
import {
  cx,
  formatTime,
  IconButton,
  type IconButtonProps,
  LiveBadge,
  Logo,
  PillButton,
  type PillButtonProps,
  ProgressBar,
  ViewerBadge,
} from "../ui";
import styles from "./PlayerChrome.module.css";
import type { Controls, Panel, PlayerActions } from "./PlayerScreen";
import { IN_THE_PAGE, type PresentationState } from "./presentation";
import { untilLine } from "./programme";
import { useIdle } from "./useIdle";
import { VolumeSlider } from "./VolumeSlider";

export interface PlayerChromeProps {
  /** The channel on screen. Null while there is no picture yet. */
  channel: ChannelNowNext | null;
  /** The wall clock, for how far through the programme is. */
  now: Timestamp;
  /** How many are watching across every channel: the top bar's "5 watching". */
  watching: number;
  muted: boolean;
  /** From 0 to 1. */
  volume: number;
  /**
   * False where the browser keeps the volume to itself, as an iPad before
   * iPadOS 26 does. "Mute" is then drawn without the slider. Left out, the
   * page can set it.
   */
  canSetVolume?: boolean;
  /** True on a touch screen, where the invitation reads "Tap to unmute". */
  touch: boolean;
  controls: Controls;
  /**
   * What is open. Beside the drawer the now playing block shrinks to the
   * bottom left, with the controls beneath it and no progress bar (ticket
   * 20). Under the guide only the top bar stays (ticket 21): the bottom
   * block fades with the sheet and is out of reach. The control that opened
   * a menu is marked while it is open (ticket 22).
   */
  open: Panel | null;
  /**
   * Whether the page is in full screen and the picture in a window of its
   * own, and whether the browser can do each. A control the browser cannot
   * work is not drawn. Left out, the picture is in the page and both are
   * offered, as the artboards draw it.
   */
  presentation?: PresentationState;
  /**
   * True while the picture is stopped and waits for the viewer. The chrome
   * then stays up and says "Paused" where it said "Live". Left out, it plays.
   */
  paused?: boolean;
  /**
   * Given the bottom block, what is playing and the controls, while it is in
   * sight, and null while it is not, so that the screen can lift the
   * captions above it while it shows.
   */
  placeBottom?: (block: HTMLDivElement | null) => void;
  actions: Pick<
    PlayerActions,
    | "play"
    | "setMuted"
    | "setVolume"
    | "togglePictureInPicture"
    | "toggleFullScreen"
    | "setControls"
    | "open"
    | "close"
  >;
}

/** What a control that opens a panel needs: which is open, and how to ask. */
type Opening = Pick<PlayerChromeProps, "open"> & {
  actions: Pick<PlayerActions, "open" | "close">;
};

/** The `id` of each panel the chrome opens, from the panel's own file. */
const PANEL_IDS = {
  drawer: CHANNEL_DRAWER_ID,
  guide: GUIDE_SHEET_ID,
  "captions-audio": captionsAudioId,
  watching: WATCHING_MENU_ID,
} satisfies Partial<Record<Panel, string>>;

/** The props of a control that opens `panel`, and closes it when it is open. */
function opener(panel: keyof typeof PANEL_IDS, { open, actions }: Opening) {
  const expanded = open === panel;
  return {
    "aria-haspopup": "dialog" as const,
    "aria-expanded": expanded,
    // A closed panel is not in the page, so there is nothing to name.
    "aria-controls": expanded ? PANEL_IDS[panel] : undefined,
    onClick: () => (expanded ? actions.close() : actions.open(panel)),
  };
}

/**
 * What each control is, wherever it is drawn. A layout that changes, as the
 * phone's does when it is turned, finds a control's counterpart by it.
 */
export type ControlPlace =
  | "sound"
  | "captions"
  | "audio"
  | "pictureInPicture"
  | "fullScreen"
  | "guide"
  | "channels";

/** The props that mark a control as being at `place`. */
const at = (place: ControlPlace) => ({ "data-place": place });

export interface GivesWayProps {
  /** What is open over the chrome, if anything. */
  open: Panel | null;
  /**
   * Whether the layout opens the drawer beside it rather than over it, so
   * that only the guide takes its place. Left out, the drawer takes its
   * place too. It is the same for a layout whatever is open.
   */
  drawerOpensBeside?: boolean;
  /**
   * Given the element while no panel takes its place, and null while one
   * does, as `placeBottom` asks.
   */
  place?: ((part: HTMLDivElement | null) => void) | undefined;
  /** Where it is drawn, from the layout's own stylesheet. */
  className: string | undefined;
  children?: ReactNode;
}

/**
 * A part of a chrome that the drawer and the guide take the place of: its
 * bottom block, or the shade behind it. Under either it stays drawn, unseen
 * and out of reach, so that it fades as the panel arrives and leaves instead
 * of going and coming back at once.
 */
export function GivesWay({
  open,
  drawerOpensBeside = false,
  place,
  className,
  children,
}: GivesWayProps) {
  const under = open === "guide" || (open === "drawer" && !drawerOpensBeside);
  return (
    <div
      className={cx(styles.givesWay, className)}
      ref={under ? undefined : place}
      data-under-panel={under || undefined}
      inert={under}
    >
      {children}
    </div>
  );
}

export type PlayerShadesProps = Pick<
  PlayerChromeProps,
  "channel" | "controls" | "open"
>;

/**
 * The shades the chrome is read against: one behind the top bar, one behind
 * the bottom block while there is one. They are drawn apart from the chrome,
 * beneath the drawer and the guide sheet, and come and go with it.
 */
export function PlayerShades({ channel, controls, open }: PlayerShadesProps) {
  return (
    <div className={styles.shades} data-controls={controls}>
      <div className={styles.shadeTop} />
      {channel && (
        <GivesWay
          open={open}
          drawerOpensBeside
          className={styles.shadeBottom}
        />
      )}
    </div>
  );
}

/**
 * What sits over the picture: the top bar, what is playing and the controls.
 * It is drawn above the drawer and the guide sheet, so it lets presses
 * through everywhere but on its own controls. Its shades are `PlayerShades`.
 *
 * Without a channel there is nothing to describe or control, so only the top
 * bar shows.
 */
export function PlayerChrome({
  channel,
  now,
  watching,
  muted,
  volume,
  canSetVolume,
  touch,
  controls,
  open,
  presentation,
  paused = false,
  placeBottom,
  actions,
}: PlayerChromeProps) {
  const root = useRef<HTMLDivElement>(null);
  useIdle(root, {
    controls,
    hold: open !== null || paused,
    setControls: actions.setControls,
  });

  const underGuide = open === "guide";
  // Under the guide the bottom block keeps the arrangement it had, so that
  // it fades out as it was when the guide takes the drawer's place.
  const [arranged, setArranged] = useState(open);
  if (!underGuide && arranged !== open) setArranged(open);
  const besideDrawer = (underGuide ? arranged : open) === "drawer";
  const programme = besideDrawer ? null : (channel?.now ?? null);

  return (
    <div
      ref={root}
      className={styles.chrome}
      data-controls={controls}
      data-beside-drawer={besideDrawer || undefined}
      // Without a programme there is no progress row under the controls, so
      // they sit lower, and the captions and audio menu, drawn just after the
      // chrome, follows them down. It goes by the channel alone, so a menu
      // closing as the drawer or the guide opens stays where it was.
      data-no-programme={(channel !== null && !channel.now) || undefined}
    >
      <TopBar watching={watching} open={open} actions={actions} />

      {channel && (
        // The drawer opens beside it, and it is arranged for that. In a
        // window too narrow for both, the stylesheet hides it there instead.
        <GivesWay
          open={open}
          drawerOpensBeside
          place={controls === "shown" ? placeBottom : undefined}
          className={styles.bottom}
        >
          <div className={styles.row}>
            <NowPlaying channel={channel} paused={paused} />
            <ControlRow
              muted={muted}
              volume={volume}
              canSetVolume={canSetVolume}
              touch={touch}
              open={open}
              presentation={presentation}
              actions={actions}
            />
          </div>
          {programme && <ProgrammeProgress programme={programme} now={now} />}
        </GivesWay>
      )}
    </div>
  );
}

export type TopBarProps = Pick<PlayerChromeProps, "watching"> &
  Opening & {
    /**
     * Whether "5 watching" opens the who is watching menu. Left out, it does.
     * The phone has no such menu, and writes it as plain text (D15).
     */
    watchingMenu?: boolean;
  };

/** The wordmark, how many are watching, and the way to the channels and the guide. */
export function TopBar({
  watching,
  watchingMenu = true,
  ...opening
}: TopBarProps) {
  return (
    <header className={styles.topBar}>
      <div className={styles.wordmark}>Discord TV</div>
      <div className={styles.cluster}>
        {/* With nobody watching the menu would be empty. */}
        {watching > 0 && (
          <ViewerBadge
            count={watching}
            {...(watchingMenu
              ? opener("watching", opening)
              : { className: styles.watchingText })}
          />
        )}
        <PanelPill panel="drawer" {...opening} />
        <PanelPill panel="guide" {...opening} />
      </div>
    </header>
  );
}

const PANEL_PILLS = {
  drawer: { icon: "channels", label: "Channels", place: "channels" },
  guide: { icon: "guide", label: "Guide", place: "guide" },
} as const;

export type PanelPillProps = Opening &
  Pick<PillButtonProps, "ref"> & {
    panel: keyof typeof PANEL_PILLS;
  };

/**
 * The small outlined pill that opens the channels or the guide, and closes
 * it when it is open, as the top bar draws them.
 */
export function PanelPill({ panel, ref, ...opening }: PanelPillProps) {
  const { icon, label, place } = PANEL_PILLS[panel];
  return (
    <PillButton
      ref={ref}
      variant="outline"
      size="sm"
      icon={icon}
      {...at(place)}
      {...opener(panel, opening)}
    >
      {label}
    </PillButton>
  );
}

export interface NowPlayingProps {
  channel: ChannelNowNext;
  paused?: boolean;
  /**
   * How large the programme's title is. Left out, it is the desktop's; the
   * phone's is `md`. Beside the drawer the desktop's is smaller still.
   */
  titleSize?: "xl" | "md";
  /**
   * Something at the end of the first line, such as how many are watching.
   * It sits beside the channel's line, which is cut short before it.
   */
  end?: ReactNode;
}

/**
 * "Live", the channel's logo, number and name, and what the guide says is
 * on. A channel the guide knows nothing about shows as its number and name
 * alone. While the picture is stopped, "Live" reads "Paused".
 */
export function NowPlaying({
  channel,
  paused,
  titleSize = "xl",
  end,
}: NowPlayingProps) {
  const line = (
    <p className={styles.channel}>
      <LiveBadge paused={paused} />{" "}
      {/* Small, and only when there is one: the line says the name. */}
      <Logo
        channel={channel.number}
        name={channel.name}
        size="sm"
        named
        standIn={false}
      />{" "}
      <span className={styles.name}>
        {channel.number} {channel.name}
      </span>
    </p>
  );
  return (
    <div className={styles.nowPlaying}>
      {/* Beside the line, not in it, so it is read as a part of its own. */}
      {end ? (
        <div className={styles.firstLine}>
          {line}
          {end}
        </div>
      ) : (
        line
      )}
      {channel.now && (
        <>
          <h1
            className={cx(styles.title, titleSize === "md" && styles.titleMd)}
          >
            {channel.now.title}
          </h1>
          <p className={styles.line}>{untilLine(channel.now)}</p>
        </>
      )}
    </div>
  );
}

export interface ProgrammeProgressProps {
  programme: Programme;
  /** The wall clock. */
  now: Timestamp;
}

/** When the programme started and ends, with a line between that fills. */
export function ProgrammeProgress({ programme, now }: ProgrammeProgressProps) {
  const { startsAt, endsAt } = programme;
  return (
    <div className={styles.progress}>
      <span>{formatTime(startsAt, { amPm: false })}</span>
      <ProgressBar
        label="Programme progress"
        value={(now - startsAt) / (endsAt - startsAt)}
        className={styles.bar}
      />
      <span>{formatTime(endsAt, { amPm: false })}</span>
    </div>
  );
}

export type UnmutePillProps = Pick<PlayerChromeProps, "touch"> &
  Pick<PillButtonProps, "ref" | "onClick">;

/** The quiet invitation the page starts with (D1): the one solid pill. */
export function UnmutePill({ touch, ...button }: UnmutePillProps) {
  return (
    <PillButton variant="solid" size="sm" icon="muted" {...button}>
      {touch ? "Tap to unmute" : "Click to unmute"}
    </PillButton>
  );
}

export type ControlRowProps = Pick<
  PlayerChromeProps,
  | "muted"
  | "volume"
  | "canSetVolume"
  | "touch"
  | "open"
  | "presentation"
  | "actions"
>;

/**
 * The controls under what is playing: the sound, then `PictureControls`.
 * Muted, the invitation to unmute stands in for "Mute" and the slider.
 * Without `canSetVolume`, as on a phone, "Mute" has no slider.
 */
export function ControlRow({
  muted,
  volume,
  canSetVolume = true,
  touch,
  open,
  presentation,
  actions,
}: ControlRowProps) {
  // "Mute" and the invitation to unmute take each other's place. Focus that
  // was on the one taken away would be left nowhere, so it moves to the other.
  const hadFocus = useRef(false);
  const sound = useCallback((node: HTMLButtonElement) => {
    if (hadFocus.current && document.activeElement === document.body) {
      node.focus();
    }
    hadFocus.current = false;
    return () => {
      hadFocus.current = document.activeElement === node;
    };
  }, []);

  return (
    <div className={styles.controls} role="group" aria-label="Controls">
      {muted ? (
        <UnmutePill
          ref={sound}
          {...at("sound")}
          touch={touch}
          onClick={() => actions.setMuted(false)}
        />
      ) : (
        <>
          <IconButton
            ref={sound}
            {...at("sound")}
            icon="volume"
            label="Mute"
            onClick={() => actions.setMuted(true)}
          />
          {canSetVolume && (
            <VolumeSlider volume={volume} onChange={actions.setVolume} />
          )}
        </>
      )}
      <PictureControls
        open={open}
        presentation={presentation}
        actions={actions}
      />
    </div>
  );
}

export type PictureControlsProps = Pick<
  PlayerChromeProps,
  "open" | "presentation"
> & {
  actions: Pick<
    PlayerActions,
    "open" | "close" | "togglePictureInPicture" | "toggleFullScreen"
  >;
  size?: IconButtonProps["size"];
  /**
   * Whether "Captions" is underlined while the menu of tracks is open. Left
   * out, it is. Where that menu dims what is under it, neither is.
   */
  mark?: boolean;
};

/**
 * The controls after the sound: "Captions", "Audio track", "Picture in
 * picture" and "Full screen". A control the browser cannot work is not
 * drawn.
 */
export function PictureControls({
  open,
  presentation,
  actions,
  size,
  mark = true,
}: PictureControlsProps) {
  // One menu holds the captions and the audio tracks, and either control
  // opens it. Both say so, and the artboard underlines the first.
  const tracks = opener("captions-audio", { open, actions });
  const { canPictureInPicture, pictureInPicture, canFullScreen, fullScreen } =
    presentation ?? IN_THE_PAGE;
  return (
    <>
      <IconButton
        size={size}
        icon="captions"
        {...at("captions")}
        label="Captions"
        mark={mark}
        {...tracks}
      />
      <IconButton
        size={size}
        icon="audio"
        {...at("audio")}
        label="Audio track"
        mark={false}
        {...tracks}
      />
      {canPictureInPicture && (
        <IconButton
          size={size}
          icon="pictureInPicture"
          {...at("pictureInPicture")}
          label="Picture in picture"
          // Said only when the page has said where the picture is.
          aria-pressed={presentation && pictureInPicture}
          onClick={() => actions.togglePictureInPicture()}
        />
      )}
      {canFullScreen && (
        <IconButton
          size={size}
          icon={fullScreen ? "exitFullScreen" : "fullScreen"}
          {...at("fullScreen")}
          label={fullScreen ? "Exit full screen" : "Full screen"}
          onClick={() => actions.toggleFullScreen()}
        />
      )}
    </>
  );
}
