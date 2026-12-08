import type { ReactNode } from "react";
import { cx } from "./cx";
import overlay from "./overlay.module.css";
import styles from "./Popover.module.css";
import { useDialog } from "./useDialog";
import { useHeld } from "./usePresence";

export interface PopoverProps {
  open: boolean;
  /** The accessible name, such as "Captions and audio". */
  label: string;
  /** For the `aria-controls` of the control that opens it. */
  id?: string;
  /** Called on Esc and on a press outside. */
  onClose: () => void;
  /** Where it sits and how wide it is: the screen's to decide. */
  className?: string;
  children: ReactNode;
}

/**
 * A small blurred panel for a menu. The picture and the chrome around it
 * stay usable.
 *
 * Give the control that opens it `aria-expanded`. A press on a control with
 * `aria-expanded="true"` is left to that control, so it can close the menu
 * it opened. Where other controls on the screen can be expanded too, also
 * give the popover an `id` and its control the same `aria-controls`.
 */
export function Popover({
  open,
  label,
  id,
  onClose,
  className,
  children,
}: PopoverProps) {
  const { mounted, dialogProps } = useDialog({
    open,
    label,
    id,
    onClose,
    closeOnOutsidePress: true,
  });
  const shown = useHeld(children, !open);
  if (!mounted) return null;

  return (
    <div
      {...dialogProps}
      className={cx(overlay.panel, styles.popover, className)}
    >
      {shown}
    </div>
  );
}
