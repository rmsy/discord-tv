import type {
  ChannelNowNext,
  ChannelNumber,
  GuideResponse,
  Timestamp,
} from "@discord-tv/shared";
import type { ReactNode } from "react";
import type { PlayerActions } from "../player/PlayerScreen";
import { BottomSheet, formatTime, IconButton, TabPanel, Tabs } from "../ui";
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

/** A day the guide can show. */
type GuideDay = (typeof DAYS)[number];

/** The day asked for, or today when there is no such day. */
const dayOf = (day: number): GuideDay => DAYS[day] ?? DAYS[0];

export interface DayTabsProps {
  /** Ties the tabs to their `DayPanel`. Give both the same value. */
  id: string;
  /** 0 is today, 1 is tomorrow. */
  day: number;
  onSelect: (day: number) => void;
  className?: string;
}

/** The guide's tabs, "Today" and "Tomorrow" (D29). */
export function DayTabs({ id, day, onSelect, className }: DayTabsProps) {
  return (
    <Tabs
      id={id}
      label="Day"
      tabs={DAYS}
      selected={dayOf(day).id}
      onSelect={(tab) => onSelect(DAYS.findIndex(({ id }) => id === tab))}
      className={className}
    />
  );
}

export interface DayPanelProps {
  /** The `id` given to the `DayTabs`. */
  tabsId: string;
  /** 0 is today, 1 is tomorrow. */
  day: number;
  className?: string;
  /** Draws the day the tabs are on. */
  children: (day: GuideDay) => ReactNode;
}

/** What the selected day tab shows. */
export function DayPanel({ tabsId, day, className, children }: DayPanelProps) {
  const shown = dayOf(day);
  return (
    <TabPanel tabsId={tabsId} tab={shown.id} className={className}>
      {children(shown)}
    </TabPanel>
  );
}

/** The guide: a sheet over the lower half that leaves the picture playing. */
export function GuideSheet({
  guide,
  channels,
  current,
  now,
  actions,
}: GuideSheetProps) {
  return (
    <BottomSheet
      variant="peek"
      open={guide !== null}
      label="Guide"
      id={GUIDE_SHEET_ID}
      onClose={actions.close}
      className={styles.sheet}
    >
      {/* The sheet keeps this drawn while it leaves, though `guide` is null. */}
      {guide && (
        <>
          <div className={styles.header}>
            <div className={styles.lead}>
              <h2 className={styles.heading}>Guide</h2>
              <DayTabs
                id={TABS_ID}
                day={guide.day}
                onSelect={actions.setGuideDay}
              />
            </div>
            <div className={styles.tail}>
              <span className={styles.clock}>{formatTime(now)}</span>
              <IconButton
                icon="close"
                label="Close guide"
                onClick={actions.close}
              />
            </div>
          </div>
          <DayPanel tabsId={TABS_ID} day={guide.day} className={styles.panel}>
            {(day) => (
              <GuideGrid
                // A day opens at its own start, not where the last one was left.
                key={day.id}
                label={day.label}
                window={guide.window}
                channels={channels}
                current={current}
                now={now}
                onTune={actions.tune}
              />
            )}
          </DayPanel>
        </>
      )}
    </BottomSheet>
  );
}
