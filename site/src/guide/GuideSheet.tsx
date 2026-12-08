import type {
  ChannelNowNext,
  ChannelNumber,
  GuideResponse,
  Timestamp,
} from "@discord-tv/shared";
import { useState } from "react";
import type { PlayerActions } from "../player/PlayerScreen";
import { BottomSheet, IconButton, TabPanel, Tabs } from "../ui";
import { clock } from "./clock";
import { GuideGrid } from "./GuideGrid";
import styles from "./GuideSheet.module.css";

export interface GuideSheetProps {
  /** The day the sheet is on and what the guide holds for it. Null while the sheet is closed. */
  guide: {
    /** 0 is today, 1 is tomorrow. */
    day: number;
    window: GuideResponse;
  } | null;
  /** Every channel, for the names beside the rows. */
  channels: ChannelNowNext[];
  /** The channel on screen. Null while there is no picture yet. */
  current: ChannelNumber | null;
  /** The wall clock, for the clock and the line that marks the present. */
  now: Timestamp;
  actions: Pick<PlayerActions, "tune" | "setGuideDay" | "close">;
}

/** The sheet's id, for the `aria-controls` of the control that opens it. */
export const GUIDE_SHEET_ID = "guide-sheet";

/** The day tabs in order: a tab's place is the day it asks for (D29). */
const DAYS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
] as const;
const TABS_ID = "guide-day";

/** The guide: a sheet over the lower half that leaves the picture playing. */
export function GuideSheet({
  guide,
  channels,
  current,
  now,
  actions,
}: GuideSheetProps) {
  // The sheet stays in the page while it leaves, so what it last showed
  // stays drawn until it has gone.
  const [shown, setShown] = useState(guide);
  if (guide && guide !== shown) setShown(guide);
  const day = (shown && DAYS[shown.day]) ?? DAYS[0];

  return (
    <BottomSheet
      variant="peek"
      open={guide !== null}
      label="Guide"
      id={GUIDE_SHEET_ID}
      onClose={actions.close}
      className={styles.sheet}
    >
      {shown && (
        <>
          <div className={styles.header}>
            <div className={styles.lead}>
              <h2 className={styles.heading}>Guide</h2>
              <Tabs
                id={TABS_ID}
                label="Day"
                tabs={DAYS}
                selected={day.id}
                onSelect={(id) =>
                  actions.setGuideDay(DAYS.findIndex((tab) => tab.id === id))
                }
              />
            </div>
            <div className={styles.tail}>
              <span className={styles.clock}>{clock.format(now)}</span>
              <IconButton
                icon="close"
                label="Close guide"
                onClick={actions.close}
              />
            </div>
          </div>
          <TabPanel tabsId={TABS_ID} tab={day.id} className={styles.panel}>
            <GuideGrid
              // A day opens at its own start, not where the last one was left.
              key={day.id}
              label={day.label}
              window={shown.window}
              channels={channels}
              current={current}
              now={now}
              onTune={actions.tune}
            />
          </TabPanel>
        </>
      )}
    </BottomSheet>
  );
}
