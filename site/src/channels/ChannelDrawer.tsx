import type {
  Availability,
  ChannelNowNext,
  ChannelNumber,
  DrawerTab,
  ViewerCounts,
} from "@discord-tv/shared";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import type { PlayerActions } from "../player/PlayerScreen";
import {
  cx,
  Drawer,
  IconButton,
  ListRow,
  Logo,
  TabPanel,
  Tabs,
  ViewerBadge,
  type Tab,
} from "../ui";
import styles from "./ChannelDrawer.module.css";
import { nextLine } from "./nextLine";
import { centre, scrollerOf } from "./scroll";

export interface ChannelDrawerProps {
  open: boolean;
  /** Every channel, in the order they are listed. */
  channels: ChannelNowNext[];
  /** The channel on screen. Null while there is no picture yet. */
  current: ChannelNumber | null;
  viewers: ViewerCounts;
  /** Which channels can be watched right now. The rest are dimmed. */
  availability: Availability;
  favorites: ChannelNumber[];
  tab: DrawerTab;
  actions: Pick<
    PlayerActions,
    "tune" | "toggleFavorite" | "setDrawerTab" | "close"
  >;
}

/**
 * A row has two controls, the row itself and its star, each marked with
 * `data-control`. This is every row's control of one kind, from the top of
 * the list down.
 */
function column(list: HTMLElement | null, kind: string | undefined) {
  return [
    ...(list?.querySelectorAll<HTMLElement>(`[data-control="${kind}"]`) ?? []),
  ];
}

/** The drawer's id, for the `aria-controls` of the control that opens it. */
export const CHANNEL_DRAWER_ID = "channel-drawer";

const tabs: readonly Tab<DrawerTab>[] = [
  { id: "all", label: "All channels" },
  { id: "favorites", label: "Favorites" },
];

/**
 * The side drawer that lists the channels: the one place to change channel.
 * Which tab it opens on is the page's to decide (D13). It shows the one it
 * is given.
 */
export function ChannelDrawer({
  open,
  tab,
  actions,
  ...lists
}: ChannelDrawerProps) {
  const tabsId = useId();
  return (
    <Drawer
      open={open}
      label="Channels"
      id={CHANNEL_DRAWER_ID}
      onClose={actions.close}
      header={
        <div className={styles.header}>
          <Tabs
            id={tabsId}
            label="Channels"
            tabs={tabs}
            selected={tab}
            onSelect={actions.setDrawerTab}
          />
          <IconButton
            icon="close"
            label="Close channels"
            onClick={actions.close}
          />
        </div>
      }
    >
      <ChannelList tabsId={tabsId} tab={tab} actions={actions} {...lists} />
    </Drawer>
  );
}

export interface ChannelListProps extends Omit<
  ChannelDrawerProps,
  "open" | "actions"
> {
  actions: Pick<PlayerActions, "tune" | "toggleFavorite">;
  /** The `id` given to the `Tabs` that choose the tab. */
  tabsId: string;
  /**
   * `drawer` rows say what is on now and what is next, and the channel on
   * screen is brought to the middle of the box that scrolls them. `phone`
   * rows are smaller and say what is on now and the channel's name, on a
   * page that stays where the viewer left it.
   */
  variant?: "drawer" | "phone";
}

/**
 * One tab's panel of rows: which channels it lists, which can be watched,
 * and where focus goes. The list is one Tab stop, on one row and then on its
 * star. Up, Down, Home and End move between rows, staying on the row or on
 * the star.
 */
export function ChannelList({ tabsId, ...list }: ChannelListProps) {
  return (
    <TabPanel tabsId={tabsId} tab={list.tab}>
      {/* Each tab's list starts afresh, with the channel on screen in view. */}
      <Rows key={list.tab} {...list} />
    </TabPanel>
  );
}

function Rows({
  channels,
  current,
  viewers,
  availability,
  favorites,
  tab,
  actions,
  variant = "drawer",
}: Omit<ChannelListProps, "tabsId">) {
  const phone = variant === "phone";
  const rowSize = phone ? "md" : "lg";
  const list = useRef<HTMLDivElement>(null);
  /** The row focus was last on. */
  const [focused, setFocused] = useState<ChannelNumber | null>(null);
  /** The control that has focus now: how far down the list, and which kind. */
  const holding = useRef<{ index: number; control?: string } | null>(null);
  /** Whether the list has been centred once. */
  const drawn = useRef(false);

  const listed =
    tab === "favorites"
      ? channels.filter((channel) => favorites.includes(channel.number))
      : channels;
  // The row Tab stops on, and where focus starts when a drawer opens: the
  // row it was last on, else the channel on screen, else the first.
  const stop =
    [focused, current].find((number) =>
      listed.some((channel) => channel.number === number),
    ) ?? listed[0]?.number;

  // Focus arrives without scrolling, so the channel on screen is brought to
  // the middle of the list here, and again if it changes to a row that is
  // out of view. `scrollIntoView` would also move whatever else can scroll,
  // the picture included.
  useLayoutEffect(() => {
    if (phone || !list.current) return;
    const scroller = scrollerOf(list.current);
    if (!scroller) return;
    const first = !drawn.current;
    drawn.current = true;
    const row = list.current.querySelector('[aria-current="true"]');
    if (row) centre(scroller, row, { unlessInView: !first });
    // The box that scrolls outlives the list of the tab before.
    else if (first) scroller.scrollTop = 0;
  }, [phone, current]);

  // A row that leaves the list takes focus with it, as a favorite does when
  // its star is pressed on the Favorites tab. Focus goes to the control that
  // moved up into its place. React sends no blur for what it removes.
  useLayoutEffect(() => {
    const held = holding.current;
    if (!held || document.activeElement !== document.body) return;
    holding.current = null;
    const controls = column(list.current, held.control);
    const next = controls[Math.min(held.index, controls.length - 1)];
    (next ?? emptied(list.current))?.focus();
  });

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // With a modifier the key is the browser's.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Enter held down presses once. Without this it would go on to press the
    // star that takes the place of one that has gone.
    if (event.key === "Enter" && event.repeat) event.preventDefault();
    const control = event.currentTarget;
    const controls = column(list.current, control.dataset.control);
    const at = controls.indexOf(control);
    const last = controls.length - 1;
    const target = {
      ArrowDown: Math.min(at + 1, last),
      ArrowUp: Math.max(at - 1, 0),
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) return;

    // The key is spent here, so a page shortcut on the same key stays quiet.
    event.preventDefault();
    event.stopPropagation();
    controls[target]?.focus();
  }

  function canWatch(number: ChannelNumber) {
    return (
      availability.anyChannel ||
      number === current ||
      availability.joinable.includes(number)
    );
  }

  return (
    <div ref={list}>
      {listed.length === 0 && tab === "favorites" ? (
        <p className={cx(styles.empty, styles[variant])}>
          Star a channel to add it here.
        </p>
      ) : (
        <div role="list">
          {listed.map((channel, index) => {
            const { number } = channel;
            const favorite = favorites.includes(number);
            const watching = viewers[number] ?? 0;
            const roving = {
              tabIndex: number === stop ? 0 : -1,
              onFocus: (event: FocusEvent<HTMLButtonElement>) => {
                setFocused(number);
                holding.current = {
                  index,
                  control: event.currentTarget.dataset.control,
                };
              },
              onBlur: () => {
                holding.current = null;
              },
              onKeyDown,
            };
            return (
              <div role="listitem" key={number}>
                <ListRow
                  size={rowSize}
                  lead={number}
                  logo={
                    <Logo
                      channel={number}
                      name={channel.name}
                      size={rowSize}
                      // The phone's row says the name, under what is on.
                      named={phone || !channel.now}
                    />
                  }
                  // A channel the guide knows nothing about has only its name.
                  title={channel.now?.title ?? channel.name}
                  sub={
                    phone
                      ? channel.now && channel.name
                      : channel.next && nextLine(channel.next)
                  }
                  meta={
                    watching > 0 && <ViewerBadge count={watching} compact />
                  }
                  current={number === current}
                  dimmed={!canWatch(number)}
                  data-control="row"
                  // Where a drawer puts focus as it opens.
                  data-autofocus={(!phone && number === stop) || undefined}
                  onClick={() => actions.tune(number)}
                  {...roving}
                  trailing={
                    <IconButton
                      icon="star"
                      filled={favorite}
                      aria-pressed={favorite}
                      label={`Favorite ${number}`}
                      onClick={() => actions.toggleFavorite(number)}
                      data-control="star"
                      {...roving}
                    />
                  }
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Where focus goes when the last row leaves the list: the drawer it is in,
 * or with none, the tab that shows the list.
 */
function emptied(list: HTMLElement | null) {
  const panel = list?.closest('[role="tabpanel"]');
  const tab = panel?.getAttribute("aria-labelledby");
  return (
    list?.closest<HTMLElement>('[role="dialog"]') ??
    (tab ? document.getElementById(tab) : null)
  );
}
