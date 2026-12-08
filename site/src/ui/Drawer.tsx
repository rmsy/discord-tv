import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Drawer.module.css";
import overlay from "./overlay.module.css";
import { useDialog } from "./useDialog";
import { useHeld } from "./usePresence";

export interface DrawerProps {
  open: boolean;
  /** The accessible name, such as "Channels". */
  label: string;
  /** For the `aria-controls` of the control that opens it. */
  id?: string;
  /** Called on Esc. */
  onClose: () => void;
  /** Stays put above the scrolling content: tabs, a close button. */
  header?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * A panel down the right side, over a shade that fades into the picture.
 * The rest of the screen stays usable beside it.
 */
export function Drawer({
  open,
  label,
  id,
  onClose,
  header,
  className,
  children,
}: DrawerProps) {
  const { mounted, leaving, dialogProps } = useDialog({
    open,
    label,
    id,
    onClose,
  });
  const shown = useHeld(children, !open);
  const shownHeader = useHeld(header, !open);
  if (!mounted) return null;

  return (
    <div className={overlay.root}>
      <div
        className={cx(overlay.backdrop, styles.shade)}
        data-leaving={leaving || undefined}
      />
      <div
        {...dialogProps}
        className={cx(overlay.panel, styles.panel, className)}
      >
        {shownHeader}
        <div className={styles.content}>{shown}</div>
      </div>
    </div>
  );
}
