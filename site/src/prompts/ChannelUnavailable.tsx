import type {
  ChannelNowNext,
  ChannelNumber,
  ViewerCounts,
} from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";
import { ListRow, PillButton, Scrim, ViewerBadge } from "../ui";
import styles from "./ChannelUnavailable.module.css";
import prompt from "./prompt.module.css";

export interface ChannelUnavailableProps {
  /**
   * The channel that could not be watched and the channels that are on
   * instead. Null while the prompt is not showing.
   */
  failure: { channel: ChannelNumber; joinable: ChannelNumber[] } | null;
  /** Every channel, for the titles of the ones that are on. */
  channels: ChannelNowNext[];
  viewers: ViewerCounts;
  /** The channel to stay on. Null when the viewer is not on one. */
  current: ChannelNumber | null;
  actions: Pick<PlayerActions, "tune" | "stay" | "open">;
}

/**
 * "9.1 isn't available right now", with the channels that can be joined.
 * Esc stays on the channel that is on. With none to stay on, the prompt has
 * to be answered: "Channels" puts it away and opens the channel drawer, or
 * "Try again" (D11).
 */
export function ChannelUnavailable({
  failure,
  channels,
  viewers,
  current,
  actions,
}: ChannelUnavailableProps) {
  const heading = failure ? `${failure.channel} isn't available right now` : "";

  // In the order the channels are listed everywhere else, the viewer's own
  // first. Without another channel to join there is nothing to choose from.
  const on = channels.filter((channel) =>
    failure?.joinable.includes(channel.number),
  );
  const own = on.filter((channel) => channel.number === current);
  const others = on.filter((channel) => channel.number !== current);
  const listed = others.length > 0 ? [...own, ...others] : [];

  // With nothing to stay on, the way out is another channel.
  const answer =
    current === null
      ? () => {
          actions.stay();
          actions.open("drawer");
        }
      : () => actions.stay();

  return (
    <Scrim
      open={failure !== null}
      label={heading}
      onClose={current === null ? undefined : actions.stay}
      className={`${prompt.scrim} ${prompt.raised}`}
    >
      {failure && (
        <>
          <p className={styles.wordmark}>Discord TV</p>
          <div className={`${prompt.column} ${styles.column}`}>
            <h2 className={prompt.heading}>{heading}</h2>
            {listed.length > 0 && (
              <>
                <p className={prompt.body}>
                  You can join a channel that is already on.
                </p>
                <div className={styles.list}>
                  {listed.map(({ number, name, now }) => {
                    const here = number === current;
                    // The viewer counts, even before the count says so.
                    const count = Math.max(viewers[number] ?? 0, here ? 1 : 0);
                    return (
                      <ListRow
                        key={number}
                        size="md"
                        className={styles.row}
                        lead={number}
                        title={now?.title ?? name}
                        meta={
                          count > 0 && (
                            <ViewerBadge
                              count={count}
                              compact
                              note={here ? "you are here" : undefined}
                              className={styles.count}
                            />
                          )
                        }
                        onClick={() =>
                          here ? actions.stay() : actions.tune(number)
                        }
                      />
                    );
                  })}
                </div>
              </>
            )}
            <div className={prompt.actions}>
              <PillButton variant="solid" onClick={answer} data-autofocus>
                {current === null ? "Channels" : `Stay on ${current}`}
              </PillButton>
              <PillButton
                variant="outline"
                onClick={() => actions.tune(failure.channel)}
              >
                {current === null
                  ? "Try again"
                  : `Try ${failure.channel} again`}
              </PillButton>
            </div>
          </div>
        </>
      )}
    </Scrim>
  );
}
