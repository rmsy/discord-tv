import type { ChannelNumber, DrawerTab } from "@discord-tv/shared";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";
import type { ChannelDrawerProps } from "../channels/ChannelDrawer";
import { GUIDE_SHEET_ID } from "../guide/GuideSheet";
import {
  NowPlaying,
  ProgrammeProgress,
  type PlayerChromeProps,
} from "../player/PlayerChrome";
import {
  IconButton,
  ListRow,
  Logo,
  PillButton,
  type PillButtonProps,
  TabPanel,
  Tabs,
  ViewerBadge,
  type Tab,
} from "../ui";
import { opener } from "./opener";
import { PictureControls } from "./PictureControls";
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
  const { channel, now, watching, muted, open, actions } = chrome;
  const guidePill = useFocusBack(covered);

  return (
    // Marked as the list of channels, for focus to find as the phone turns.
    <div className={styles.player} inert={covered} data-channel-list>
      {channel && (
        <>
          <div className={styles.playing}>
            <NowPlaying channel={channel} />
            {/* Plain text: the phone has no who is watching menu (D15). */}
            {watching > 0 && (
              <ViewerBadge count={watching} className={styles.watching} />
            )}
          </div>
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
            <PictureControls
              size="lg"
              open={open}
              actions={actions}
              captionsClassName={styles.ringed}
              audioClassName={styles.ringed}
            />
          </div>
        </>
      )}
      <ChannelList
        {...list}
        guide={{
          ref: guidePill,
          ...at("guide"),
          ...opener("guide", GUIDE_SHEET_ID, chrome),
        }}
      />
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
function ChannelList({
  channels,
  current,
  viewers,
  availability,
  favorites,
  tab,
  actions,
  guide,
}: ChannelDrawerProps & { guide: Omit<PillButtonProps, "variant"> }) {
  const tabsId = useId();
  const head = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  /** Where focus is in the list: how far down, and on a row or on its star. */
  const holding = useRef<{ index: number; control: string } | null>(null);

  // A row that leaves the list takes focus with it, as a favorite does when
  // its star is pressed on the Favorites tab. Focus goes to the control that
  // moved up into its place, or to the tab when none is left. React sends no
  // blur for what it removes.
  useLayoutEffect(() => {
    const held = holding.current;
    if (!held || document.activeElement !== document.body) return;
    holding.current = null;
    const items = rows.current?.children ?? [];
    const item = items[Math.min(held.index, items.length - 1)];
    const next =
      item?.querySelector<HTMLElement>(`[data-control="${held.control}"]`) ??
      head.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    next?.focus();
  });

  const listed =
    tab === "favorites"
      ? channels.filter((channel) => favorites.includes(channel.number))
      : channels;
  const canWatch = (number: ChannelNumber) =>
    availability.anyChannel ||
    number === current ||
    availability.joinable.includes(number);

  return (
    <>
      <div ref={head} className={styles.listHead}>
        <Tabs
          id={tabsId}
          label="Channels"
          tabs={tabs}
          selected={tab}
          onSelect={actions.setDrawerTab}
        />
        <PillButton variant="outline" size="sm" icon="guide" {...guide}>
          Guide
        </PillButton>
      </div>
      <TabPanel tabsId={tabsId} tab={tab}>
        {listed.length === 0 && tab === "favorites" ? (
          <p className={styles.empty}>Star a channel to add it here.</p>
        ) : (
          <div
            ref={rows}
            role="list"
            onFocus={(event) => {
              const target: Element = event.target;
              const item = target.closest('[role="listitem"]');
              const control = target.getAttribute("data-control");
              holding.current =
                item && control
                  ? {
                      index: [...event.currentTarget.children].indexOf(item),
                      control,
                    }
                  : null;
            }}
            onBlur={() => {
              holding.current = null;
            }}
          >
            {listed.map(({ number, name, now }) => {
              const favorite = favorites.includes(number);
              const watching = viewers[number] ?? 0;
              return (
                <div role="listitem" key={number}>
                  <ListRow
                    size="md"
                    className={styles.row}
                    lead={
                      <span className={styles.lead}>
                        {number}{" "}
                        {/* The row says the name, under what is on. */}
                        <Logo channel={number} name={name} size="md" named />
                      </span>
                    }
                    // A channel the guide knows nothing about has only its name.
                    title={now?.title ?? name}
                    sub={now && name}
                    meta={
                      watching > 0 && <ViewerBadge count={watching} compact />
                    }
                    current={number === current}
                    dimmed={!canWatch(number)}
                    // Its two controls, as the drawer marks its own.
                    data-control="row"
                    onClick={() => actions.tune(number)}
                    trailing={
                      <IconButton
                        icon="star"
                        filled={favorite}
                        aria-pressed={favorite}
                        label={`Favorite ${number}`}
                        data-control="star"
                        onClick={() => actions.toggleFavorite(number)}
                        // Enter held down presses once. Without this it
                        // would go on to press the star that takes the
                        // place of one that has gone.
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && event.repeat) {
                            event.preventDefault();
                          }
                        }}
                      />
                    }
                  />
                </div>
              );
            })}
          </div>
        )}
      </TabPanel>
    </>
  );
}
