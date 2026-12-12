import type { ChannelNowNext, Programme, Timestamp } from "@discord-tv/shared";
import { useCallback, useRef, useState } from "react";
import { CHANNEL_DRAWER_ID } from "../channels/ChannelDrawer";
import { GUIDE_SHEET_ID } from "../guide/GuideSheet";
import { captionsAudioId } from "../menus/CaptionsAudio";
import { WATCHING_MENU_ID } from "../menus/Watching";
import {
  formatTime,
  IconButton,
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
    <div
      className={styles.shades}
      data-controls={controls}
      data-under-guide={open === "guide" || undefined}
    >
      <div className={styles.shadeTop} />
      {channel && <div className={styles.shadeBottom} />}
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
      data-under-guide={underGuide || undefined}
      // Without a programme there is no progress row under the controls, so
      // they sit lower, and the captions and audio menu, drawn just after the
      // chrome, follows them down. It goes by the channel alone, so a menu
      // closing as the drawer or the guide opens stays where it was.
      data-no-programme={(channel !== null && !channel.now) || undefined}
    >
      <TopBar watching={watching} open={open} actions={actions} />

      {channel && (
        // Under the guide it stays, unseen and out of reach, so that it fades
        // with the sheet as the sheet arrives and leaves.
        <div className={styles.bottom} inert={underGuide}>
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
        </div>
      )}
    </div>
  );
}

export type TopBarProps = Pick<PlayerChromeProps, "watching"> & Opening;

/** The wordmark, how many are watching, and the way to the channels and the guide. */
export function TopBar({ watching, ...opening }: TopBarProps) {
  return (
    <header className={styles.topBar}>
      <div className={styles.wordmark}>Discord TV</div>
      <div className={styles.cluster}>
        {/* With nobody watching the menu would be empty. */}
        {watching > 0 && (
          <ViewerBadge count={watching} {...opener("watching", opening)} />
        )}
        <PillButton
          variant="outline"
          size="sm"
          icon="channels"
          {...opener("drawer", opening)}
        >
          Channels
        </PillButton>
        <PillButton
          variant="outline"
          size="sm"
          icon="guide"
          {...opener("guide", opening)}
        >
          Guide
        </PillButton>
      </div>
    </header>
  );
}

/**
 * "Live", the channel's logo, number and name, and what the guide says is
 * on. A channel the guide knows nothing about shows as its number and name
 * alone. While the picture is stopped, "Live" reads "Paused".
 */
export function NowPlaying({
  channel,
  paused,
}: {
  channel: ChannelNowNext;
  paused?: boolean;
}) {
  return (
    <div className={styles.nowPlaying}>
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
        {channel.number} {channel.name}
      </p>
      {channel.now && (
        <>
          <h1 className={styles.title}>{channel.now.title}</h1>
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

type ControlRowProps = Pick<
  PlayerChromeProps,
  | "muted"
  | "volume"
  | "canSetVolume"
  | "touch"
  | "open"
  | "presentation"
  | "actions"
>;

function ControlRow({
  muted,
  volume,
  canSetVolume = true,
  touch,
  open,
  presentation = IN_THE_PAGE,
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

  // One menu holds the captions and the audio tracks, and either control
  // opens it. Both say so, and the artboard underlines the first.
  const tracks = opener("captions-audio", { open, actions });

  return (
    <div className={styles.controls} role="group" aria-label="Controls">
      {muted ? (
        <UnmutePill
          ref={sound}
          touch={touch}
          onClick={() => actions.setMuted(false)}
        />
      ) : (
        <>
          <IconButton
            ref={sound}
            icon="volume"
            label="Mute"
            onClick={() => actions.setMuted(true)}
          />
          {canSetVolume && (
            <VolumeSlider volume={volume} onChange={actions.setVolume} />
          )}
        </>
      )}
      <IconButton icon="captions" label="Captions" {...tracks} />
      <IconButton icon="audio" label="Audio track" mark={false} {...tracks} />
      {presentation.canPictureInPicture && (
        <IconButton
          icon="pictureInPicture"
          label="Picture in picture"
          aria-pressed={presentation.pictureInPicture}
          onClick={() => actions.togglePictureInPicture()}
        />
      )}
      {presentation.canFullScreen && (
        <IconButton
          icon={presentation.fullScreen ? "exitFullScreen" : "fullScreen"}
          label={presentation.fullScreen ? "Exit full screen" : "Full screen"}
          onClick={() => actions.toggleFullScreen()}
        />
      )}
    </div>
  );
}
