/**
 * The shared visual vocabulary, lifted from the Whisper design. Screens
 * compose these and import them only from here: this file also loads the
 * font, the tokens and the page defaults the primitives rely on.
 *
 * The set is complete for the screens in tickets 19 to 26. A screen that
 * needs something else files a follow-up instead of adding it here.
 *
 * An overlay keeps showing what it showed when it began to close until it
 * has left the page, so a screen can let what it shows turn empty on
 * closing. Something that is not an overlay fades the same way with
 * `usePresence` and `useHeld`.
 */
import "../styles/index.css";

export { BottomSheet, type BottomSheetProps } from "./BottomSheet";
export { cx } from "./cx";
export { handFocusBack } from "./focus";
export { Drawer, type DrawerProps } from "./Drawer";
export { Icon, type IconProps } from "./Icon";
export { IconButton, type IconButtonProps } from "./IconButton";
export type { IconName } from "./iconPaths";
export { ListRow, type ListRowProps } from "./ListRow";
export { LiveBadge, type LiveBadgeProps } from "./LiveBadge";
export { Logo, type LogoProps } from "./Logo";
export { findLogos, Logos, type LogoFinder, type LogoImage } from "./logos";
export { PillButton, type PillButtonProps } from "./PillButton";
export { PlayButton, type PlayButtonProps } from "./PlayButton";
export { Popover, type PopoverProps } from "./Popover";
export { ProgressBar, type ProgressBarProps } from "./ProgressBar";
export { Scrim, type ScrimProps } from "./Scrim";
export {
  TabPanel,
  Tabs,
  type Tab,
  type TabPanelProps,
  type TabsProps,
} from "./Tabs";
export { dayPeriod, formatTime } from "./time";
export { useHeld, usePresence } from "./usePresence";
export { ViewerBadge, type ViewerBadgeProps } from "./ViewerBadge";
