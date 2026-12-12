import type { DrawerTab } from "@discord-tv/shared";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";
import {
  ChannelList,
  type ChannelDrawerProps,
} from "../channels/ChannelDrawer";
import {
  NowPlaying,
  PanelPill,
  type PanelPillProps,
  PictureControls,
  ProgrammeProgress,
  type PlayerChromeProps,
} from "../player/PlayerChrome";
import { IconButton, Tabs, ViewerBadge, type Tab } from "../ui";
import styles from "./PortraitPlayer.module.css";
import { at } from "./useKeepPlace";

export interface PortraitPlayerProps {
  chrome: PlayerChromeProps;
  /** What the desktop gives its channel drawer. Here the channels are on the page. */
  list: ChannelDrawerProps;
  /** True while the guide lies over this, so nothing under it can be reached. */
  covered: boolean;
}

/**
 * The page under the picture on a phone held upright: what is playing, the
 * controls, and the channels. It scrolls as one, and the picture stays.
 *
 * Without a channel there is nothing to describe or control, so only the
 * channels show.
 */
export function PortraitPlayer({ chrome, list, covered }: PortraitPlayerProps) {
  const { channel, now, watching, muted, open, presentation, paused, actions } =
    chrome;
  const guidePill = useFocusBack(covered);

  return (
    // Marked as the list of channels, for focus to find as the phone turns.
    <div className={styles.player} inert={covered} data-channel-list>
      {channel && (
        <>
          <NowPlaying
            channel={channel}
            paused={paused}
            titleSize="md"
            end={
              // Plain text: the phone has no who is watching menu (D15).
              watching > 0 && (
                <ViewerBadge count={watching} className={styles.watching} />
              )
            }
          />
          {channel.now && (
            <ProgrammeProgress programme={channel.now} now={now} />
          )}
          {/* No volume slider: a phone has its own buttons for that. */}
          <div className={styles.controls} role="group" aria-label="Controls">
            <IconButton
              size="lg"
              {...at("sound")}
              icon={muted ? "muted" : "volume"}
              label={muted ? "Unmute" : "Mute"}
              onClick={() => actions.setMuted(!muted)}
            />
            {/* The sheet these open dims the page, so neither is underlined. */}
            <PictureControls
              size="lg"
              mark={false}
              open={open}
              presentation={presentation}
              actions={actions}
            />
          </div>
        </>
      )}
      <Channels {...list} guide={{ ref: guidePill, open, actions }} />
    </div>
  );
}

/**
 * The guide is opened from a control on the page it then covers. A browser
 * takes focus off a covered page, so the guide cannot hand it back when it
 * closes. This does: it gives the ref of the control to return to.
 */
function useFocusBack(covered: boolean): RefObject<HTMLButtonElement | null> {
  const control = useRef<HTMLButtonElement>(null);
  const owed = useRef(false);

  // Noted as the page is covered, before the browser takes focus away.
  useLayoutEffect(() => {
    if (covered) owed.current = document.activeElement === control.current;
  }, [covered]);

  useEffect(() => {
    if (covered || !owed.current) return;
    owed.current = false;
    // Focus that has already gone somewhere else is left where it is.
    const active = document.activeElement;
    if (active === document.body || active?.closest('[role="dialog"]')) {
      control.current?.focus({ preventScroll: true });
    }
  }, [covered]);

  return control;
}

/** The artboard's order. Which one is open is the page's to decide (D13). */
const tabs: readonly Tab<DrawerTab>[] = [
  { id: "favorites", label: "Favorites" },
  { id: "all", label: "All channels" },
];

/**
 * The channels, as the drawer lists them: the one place to change channel.
 * The tabs and the way to the guide stay in reach while the rows scroll.
 */
function Channels({
  tab,
  actions,
  guide,
  ...lists
}: ChannelDrawerProps & { guide: Omit<PanelPillProps, "panel"> }) {
  const tabsId = useId();
  return (
    <>
      <div className={styles.listHead}>
        <Tabs
          id={tabsId}
          label="Channels"
          tabs={tabs}
          selected={tab}
          onSelect={actions.setDrawerTab}
        />
        <PanelPill panel="guide" {...guide} />
      </div>
      <ChannelList
        tabsId={tabsId}
        tab={tab}
        actions={actions}
        variant="phone"
        {...lists}
      />
    </>
  );
}
