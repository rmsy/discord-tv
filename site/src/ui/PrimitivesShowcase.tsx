import { useState } from "react";
import {
  BottomSheet,
  Drawer,
  Icon,
  IconButton,
  ListRow,
  LiveBadge,
  PillButton,
  PlayButton,
  Popover,
  ProgressBar,
  Scrim,
  TabPanel,
  Tabs,
  ViewerBadge,
} from "./index";
import { iconNames } from "./iconPaths";
import styles from "./PrimitivesShowcase.module.css";

type Overlay = "drawer" | "peek" | "sheet" | "popover" | "scrim";

const channels = [
  {
    number: "5.1",
    title: "City Desk Tonight",
    next: "Market Street",
    at: "9:00",
    watching: 1,
    favorite: true,
  },
  {
    number: "7.1",
    title: "Friday Night Football",
    next: "Postgame Report",
    at: "10:00",
    watching: 3,
    favorite: true,
  },
  {
    number: "9.1",
    title: "Trivia Night Live",
    next: "The Big Draw",
    at: "9:30",
    watching: 0,
    favorite: false,
  },
  {
    number: "11.1",
    title: "Lake Country",
    next: "Concert Hall",
    at: "9:30",
    watching: 1,
    favorite: false,
  },
] as const;

const drawerTabs = [
  { id: "all", label: "All channels" },
  { id: "favorites", label: "Favorites" },
] as const;

// The last is long enough to wrap in the popover, as a long audio label
// does in the player's menu.
const captionChoices = [
  "Off",
  "English",
  "Spanish",
  "Spanish, with descriptions of sounds and music",
] as const;

export interface PrimitivesShowcaseProps {
  /** The overlays that start open. */
  open?: readonly Overlay[];
}

/**
 * Every primitive on one page, over the brightest picture there could be.
 * It is what the checks in this folder run against, and the page to look at
 * when a primitive changes: `pnpm dev`, then `/src/ui/showcase.html`.
 */
export function PrimitivesShowcase({ open = [] }: PrimitivesShowcaseProps) {
  const [shown, setShown] = useState<ReadonlySet<Overlay>>(new Set(open));
  const [tab, setTab] = useState<(typeof drawerTabs)[number]["id"]>("all");
  const [captions, setCaptions] =
    useState<(typeof captionChoices)[number]>("English");
  const [muted, setMuted] = useState(true);

  function set(overlay: Overlay, on: boolean) {
    setShown((before) => {
      const after = new Set(before);
      if (on) after.add(overlay);
      else after.delete(overlay);
      return after;
    });
  }
  const toggle = (overlay: Overlay) => set(overlay, !shown.has(overlay));

  const listed =
    tab === "all" ? channels : channels.filter((channel) => channel.favorite);

  // Two controls of one menu, as in the player: the first is underlined.
  // The page has one popover, so they open the one "5 watching" opens.
  const tracks = {
    "aria-expanded": shown.has("popover"),
    "aria-controls": "showcase-watching",
    "aria-haspopup": "dialog",
    onClick: () => toggle("popover"),
  } as const;

  const captionMenu = (
    <div>
      <h2 className={styles.optionHeading}>Captions</h2>
      {captionChoices.map((choice) => (
        <ListRow
          key={choice}
          size="option"
          title={choice}
          selected={choice === captions}
          onClick={() => setCaptions(choice)}
          wrap
        />
      ))}
    </div>
  );

  return (
    <div className={styles.frame}>
      <div className={styles.picture} />
      <div className={styles.shadeTop} />
      <div className={styles.shadeBottom} />

      {/* Before the top bar, so its shade falls behind the bar. */}
      <Drawer
        open={shown.has("drawer")}
        label="Channels"
        id="showcase-drawer"
        onClose={() => set("drawer", false)}
        header={
          <div className={styles.drawerHeader}>
            <Tabs
              id="showcase-channels"
              label="Channels"
              tabs={drawerTabs}
              selected={tab}
              onSelect={setTab}
            />
            <IconButton
              icon="close"
              label="Close channels"
              onClick={() => set("drawer", false)}
            />
          </div>
        }
      >
        <TabPanel tabsId="showcase-channels" tab={tab}>
          {listed.map((channel) => (
            <ListRow
              key={channel.number}
              lead={channel.number}
              title={channel.title}
              sub={`Next at ${channel.at}, ${channel.next}`}
              meta={
                channel.watching > 0 && (
                  <ViewerBadge count={channel.watching} compact />
                )
              }
              trailing={
                <IconButton
                  icon="star"
                  filled={channel.favorite}
                  aria-pressed={channel.favorite}
                  label={`Favorite ${channel.number}`}
                />
              }
              current={channel.number === "7.1"}
              dimmed={channel.number === "9.1"}
            />
          ))}
        </TabPanel>
      </Drawer>

      <header className={styles.topBar}>
        <div className={styles.wordmark}>Discord TV</div>
        <div className={styles.cluster}>
          <ViewerBadge
            count={5}
            aria-expanded={shown.has("popover")}
            aria-controls="showcase-watching"
            aria-haspopup="dialog"
            onClick={() => toggle("popover")}
          />
          <PillButton
            variant="outline"
            size="sm"
            icon="channels"
            aria-expanded={shown.has("drawer")}
            aria-controls="showcase-drawer"
            onClick={() => toggle("drawer")}
          >
            Channels
          </PillButton>
          <PillButton
            variant="outline"
            size="sm"
            icon="guide"
            aria-expanded={shown.has("peek")}
            aria-controls="showcase-guide"
            onClick={() => toggle("peek")}
          >
            Guide
          </PillButton>
        </div>
      </header>

      <main className={styles.nowPlaying}>
        <div className={styles.channel}>
          <LiveBadge />
          7.1 WDTV
        </div>
        <h1 className={styles.title}>Friday Night Football</h1>
        <p className={styles.line}>Harbor City at Lakeview, until 10:00 PM</p>
        <div className={styles.progress}>
          <span>7:00</span>
          <ProgressBar
            label="Programme progress"
            value={0.62}
            className={styles.grow}
          />
          <span>10:00</span>
        </div>
        <div className={styles.progress}>
          <span>Tuning</span>
          <ProgressBar label="Tuning" className={styles.grow} />
        </div>
        <div className={styles.cluster}>
          {muted ? (
            <PillButton
              variant="solid"
              size="sm"
              icon="muted"
              onClick={() => setMuted(false)}
            >
              Click to unmute
            </PillButton>
          ) : (
            <IconButton
              icon="volume"
              label="Mute"
              onClick={() => setMuted(true)}
            />
          )}
          <IconButton icon="captions" label="Captions" {...tracks} />
          <IconButton
            icon="audio"
            label="Audio track"
            mark={false}
            {...tracks}
          />
          <IconButton icon="pictureInPicture" label="Picture in picture" />
          <IconButton icon="fullScreen" label="Full screen" />
          <IconButton icon="captions" label="Captions, phone" size="lg" />
          <PlayButton />
          <PillButton variant="outline" onClick={() => set("scrim", true)}>
            Still watching?
          </PillButton>
          <PillButton variant="outline" onClick={() => set("sheet", true)}>
            Phone menu
          </PillButton>
        </div>
        <div className={styles.icons}>
          {iconNames.map((name) => (
            <Icon key={name} name={name} />
          ))}
          <Icon name="star" filled />
          <ViewerBadge count={3} compact />
          <ViewerBadge count={5} />
        </div>
      </main>

      <Popover
        open={shown.has("popover")}
        label="Watching"
        id="showcase-watching"
        onClose={() => set("popover", false)}
        className={styles.popover}
      >
        <h2 className={styles.popoverHeading}>5 watching right now</h2>
        <ListRow
          size="sm"
          lead="7.1"
          title="Friday Night Football"
          meta="3, with you"
          current
        />
        <ListRow
          size="sm"
          lead="5.1"
          title="City Desk Tonight"
          meta="1, join"
        />
        {captionMenu}
      </Popover>

      <BottomSheet
        variant="peek"
        open={shown.has("peek")}
        label="Guide"
        id="showcase-guide"
        onClose={() => set("peek", false)}
      >
        <div className={styles.sheetHeader}>
          <h2 className={styles.sheetHeading}>Guide</h2>
          <IconButton
            icon="close"
            label="Close guide"
            onClick={() => set("peek", false)}
          />
        </div>
        {channels.slice(0, 3).map((channel) => (
          <ListRow
            key={channel.number}
            size="md"
            lead={channel.number}
            title={channel.title}
            sub={`Until ${channel.at}. Then ${channel.next}`}
          />
        ))}
      </BottomSheet>

      <BottomSheet
        variant="modal"
        open={shown.has("sheet")}
        label="Captions"
        onClose={() => set("sheet", false)}
      >
        {captionMenu}
        <PillButton
          variant="solid"
          size="lg"
          stretch
          onClick={() => set("sheet", false)}
        >
          Done
        </PillButton>
      </BottomSheet>

      <Scrim
        open={shown.has("scrim")}
        label="Still watching?"
        onClose={() => set("scrim", false)}
      >
        <div className={styles.prompt}>
          <h2 className={styles.promptHeading}>Still watching?</h2>
          <p className={styles.promptLine}>
            The stream will stop in 60 seconds.
          </p>
          <ProgressBar
            label="Time left"
            value={0.7}
            className={styles.countdown}
          />
          <div className={styles.cluster}>
            <PillButton
              variant="solid"
              data-autofocus
              onClick={() => set("scrim", false)}
            >
              Keep watching
            </PillButton>
            <PillButton variant="outline" onClick={() => set("scrim", false)}>
              Stop
            </PillButton>
          </div>
        </div>
      </Scrim>
    </div>
  );
}
