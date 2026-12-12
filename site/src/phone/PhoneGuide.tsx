import { useLayoutEffect, useRef } from "react";
import { GuideGrid, type GuideGridProps } from "../guide/GuideGrid";
import {
  DayPanel,
  DayTabs,
  GUIDE_SHEET_ID,
  type GuideSheetProps,
} from "../guide/GuideSheet";
import { isOnNow } from "../guide/timeline";
import { BottomSheet, cx, formatTime, IconButton, ListRow, Logo } from "../ui";
import styles from "./PhoneGuide.module.css";
import { centre } from "../channels/scroll";

export interface PhoneGuideProps extends GuideSheetProps {
  /** True when the phone is turned sideways. */
  sideways: boolean;
}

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
  /** What either view of a day is given, besides the guide. */
  const shown = { channels, current, now, onTune: actions.tune };

  return (
    <BottomSheet
      // Upright it fills the page under the picture. Sideways it lies over
      // the picture, under the top bar, with the shade behind it.
      variant={sideways ? "peek" : "fill"}
      open={guide !== null}
      label="Guide"
      id={GUIDE_SHEET_ID}
      onClose={actions.close}
      className={cx(styles.sheet, sideways && styles.sideways)}
    >
      {guide && (
        <>
          <div className={styles.head}>
            <h2 className={styles.heading}>Guide</h2>
            <DayTabs
              id={TABS_ID}
              day={guide.day}
              onSelect={actions.setGuideDay}
              className={styles.days}
            />
            <IconButton
              icon="close"
              label="Close guide"
              onClick={actions.close}
              className={styles.close}
            />
          </div>
          <DayPanel tabsId={TABS_ID} day={guide.day} className={styles.panel}>
            {(day) =>
              day.id === "today" ? (
                <OnNow window={guide.window} {...shown} />
              ) : (
                <GuideGrid label={day.label} window={guide.window} {...shown} />
              )
            }
          </DayPanel>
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

  // The list scrolls itself, not the screen behind the guide.
  useLayoutEffect(() => {
    const scroller = list.current;
    const row = scroller?.querySelector('[aria-current="true"]');
    if (scroller && row) centre(scroller, row);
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
              lead={number}
              // With nothing on, the name is the row's title instead.
              logo={<Logo channel={number} name={name} size="md" named={!on} />}
              title={on?.title ?? name}
              sub={
                on &&
                `Until ${formatTime(on.endsAt, { amPm: false })}` +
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
