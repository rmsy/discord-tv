import type { ReactNode } from "react";
import { cx } from "./cx";
import overlay from "./overlay.module.css";
import styles from "./Scrim.module.css";
import { useDialog } from "./useDialog";
import { useHeld } from "./usePresence";

export interface ScrimProps {
  open: boolean;
  /** The accessible name, usually the prompt's heading. */
  label: string;
  /** For the `aria-controls` of the control that opens it. */
  id?: string;
  /** Called on Esc. Leave it out for a prompt that has to be answered. */
  onClose?: () => void;
  /** A darker scrim, for a prompt that is mostly text. */
  strong?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Dims and blurs the whole picture and centres a prompt over it. Focus stays
 * inside until it closes. Put `data-autofocus` on the control it should
 * start on.
 */
export function Scrim({
  open,
  label,
  id,
  onClose,
  strong = false,
  className,
  children,
}: ScrimProps) {
  const { mounted, dialogProps } = useDialog({
    open,
    label,
    id,
    onClose,
    modal: true,
  });
  const shown = useHeld(children, !open);
  if (!mounted) return null;

  return (
    <div
      {...dialogProps}
      className={cx(
        overlay.panel,
        styles.scrim,
        strong && styles.strong,
        className,
      )}
    >
      {shown}
    </div>
  );
}
