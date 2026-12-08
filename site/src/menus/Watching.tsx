import type {
  ChannelNowNext,
  ChannelNumber,
  ViewerCounts,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";
import { ListRow, Popover } from "../ui";
import styles from "./Watching.module.css";

/**
 * The menu's id. The top bar's "5 watching" button opens the menu, and if it
 * carries `aria-controls` this is the value, so a press on it is left to it.
 */
export const WATCHING_MENU_ID = "watching-menu";

export interface WatchingProps {
  open: boolean;
  /** Every channel, for the titles of the ones being watched. */
  channels: ChannelNowNext[];
  /** How many are watching each channel. A channel nobody watches is left out. */
  viewers: ViewerCounts;
  /** The viewer's own channel. Null while there is no picture yet. */
  current: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "close">;
}

interface Row {
  number: ChannelNumber;
  /** What is on, or the station's name when the guide has nothing. */
  title: string;
  count: number;
  own: boolean;
}

/**
 * One row for each channel being watched: the viewer's own first, then the
 * rest in the order the channels are listed. A channel that has left the list
 * while someone watches it comes last, with no title.
 */
function watched(
  channels: ChannelNowNext[],
  viewers: ViewerCounts,
  current: ChannelNumber | null,
): Row[] {
  const places = new Map(
    channels.map((channel, place) => [channel.number, { channel, place }]),
  );
  const place = (row: Row) =>
    row.own ? -1 : (places.get(row.number)?.place ?? channels.length);

  return Object.entries(viewers)
    .map(([number, count]) => {
      const channel = places.get(number)?.channel;
      return {
        number,
        title: channel?.now?.title ?? channel?.name ?? "",
        count,
        own: number === current,
      };
    })
    .sort((a, b) => place(a) - place(b));
}

/** The menu that shows which channels friends are on. Not on the phone (D15). */
export function Watching({
  open,
  channels,
  viewers,
  current,
  actions,
}: WatchingProps) {
  const rows = watched(channels, viewers, current);
  const total = rows.reduce((sum, row) => sum + row.count, 0);

  return (
    <Popover
      open={open}
      label="Who is watching"
      id={WATCHING_MENU_ID}
      onClose={actions.close}
      className={styles.menu}
    >
      <h2 className={styles.heading}>{total} watching right now</h2>
      {rows.map(({ number, title, count, own }) => (
        <ListRow
          key={number}
          size="sm"
          lead={number}
          title={title}
          meta={
            own ? (
              // Alone on their channel there is nobody to be with.
              `${count}, ${count === 1 ? "just you" : "with you"}`
            ) : (
              <span className={styles.join}>{count}, join</span>
            )
          }
          // Said, not drawn: the design gives the viewer's own row the same
          // thin rule and weight as the others, which `current` would change.
          aria-current={own || undefined}
          // Choosing a row puts the menu away. The viewer is already on
          // their own channel, so that row does nothing else.
          onClick={() => {
            if (!own) actions.tune(number);
            actions.close();
          }}
        />
      ))}
    </Popover>
  );
}
