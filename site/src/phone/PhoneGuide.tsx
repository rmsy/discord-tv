import { useLayoutEffect, useRef } from "react";
import { GuideGrid, type GuideGridProps } from "../guide/GuideGrid";
import { GUIDE_SHEET_ID, type GuideSheetProps } from "../guide/GuideSheet";
import { isOnNow } from "../guide/timeline";
import { formatTime } from "../player/programme";
import { BottomSheet, cx, IconButton, ListRow, TabPanel, Tabs } from "../ui";
import styles from "./PhoneGuide.module.css";

export interface PhoneGuideProps extends GuideSheetProps {
  /** True when the phone is turned sideways. */
  sideways: boolean;
}

/** The day tabs in order: a tab's place is the day it asks for (D29). */
const DAYS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
] as const;
const TABS_ID = "phone-guide-day";

/**
 * The guide on a phone. Upright it takes the page under the picture, and
 * sideways everything under the top bar. Today is a list of what is on now
 * and next. Tomorrow is the desktop guide's timeline, swiped sideways.
 */
export function PhoneGuide({
  sideways,
  guide,
  channels,
  current,
  now,
  actions,
}: PhoneGuideProps) {
  const day = (guide && DAYS[guide.day]) ?? DAYS[0];
  /** What either view of a day is given. */
  const shown = guide && {
    window: guide.window,
    channels,
    current,
    now,
    onTune: actions.tune,
  };

  return (
    <BottomSheet
      variant="peek"
      open={guide !== null}
      label="Guide"
      id={GUIDE_SHEET_ID}
      onClose={actions.close}
      className={cx(styles.sheet, sideways && styles.sideways)}
    >
      {shown && (
        <>
          <div className={styles.head}>
            <h2 className={styles.heading}>Guide</h2>
            <Tabs
              id={TABS_ID}
              label="Day"
              tabs={DAYS}
              selected={day.id}
              onSelect={(id) =>
                actions.setGuideDay(DAYS.findIndex((tab) => tab.id === id))
              }
              className={styles.days}
            />
            <IconButton
              icon="close"
              label="Close guide"
              onClick={actions.close}
              className={styles.close}
            />
          </div>
          <TabPanel tabsId={TABS_ID} tab={day.id} className={styles.panel}>
            {day.id === "today" ? (
              <OnNow {...shown} />
            ) : (
              <GuideGrid label={day.label} {...shown} />
            )}
          </TabPanel>
        </>
      )}
    </BottomSheet>
  );
}

/**
 * A row for each channel: what is on now, when it ends and what follows,
 * read from the guide by the wall clock. It opens with the channel on screen
 * in view.
 */
function OnNow({
  window,
  channels,
  current,
  now,
  onTune,
}: Omit<GuideGridProps, "label">) {
  const list = useRef<HTMLDivElement>(null);
  const guide = new Map(
    window.channels.map((row) => [row.number, row.programmes]),
  );

  // The list scrolls itself. `scrollIntoView` would also move whatever else
  // can scroll, the screen behind the guide included.
  useLayoutEffect(() => {
    const scroller = list.current;
    const row = scroller?.querySelector('[aria-current="true"]');
    if (!scroller || !row) return;
    const { top, bottom } = row.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    scroller.scrollTop += (top + bottom) / 2 - (box.top + box.bottom) / 2;
  }, []);

  return (
    <div ref={list} role="list" className={styles.rows}>
      {channels.map(({ number, name }) => {
        const programmes = guide.get(number) ?? [];
        const at = programmes.findIndex((programme) => isOnNow(programme, now));
        const on = programmes[at];
        // Only what follows straight on: "Then" says nothing of a gap.
        const next = programmes[at + 1];
        const then = on && next && next.startsAt <= on.endsAt ? next : null;
        return (
          <div role="listitem" key={number}>
            <ListRow
              size="xl"
              lead={
                <span className={styles.station}>
                  {number}{" "}
                  {/* With nothing on, the name is the row's title instead. */}
                  {on && <span className={styles.name}>{name}</span>}
                </span>
              }
              title={on?.title ?? name}
              sub={
                on &&
                `Until ${formatTime(on.endsAt, true)}` +
                  (then ? `. Then ${then.title}` : "")
              }
              current={number === current}
              onClick={() => onTune(number)}
            />
          </div>
        );
      })}
    </div>
  );
}
