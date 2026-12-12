import type { ReactNode } from "react";
import styles from "./BottomSheet.module.css";
import { cx } from "./cx";
import overlay from "./overlay.module.css";
import { swallowNextClick, useDialog } from "./useDialog";
import { useHeld } from "./usePresence";

export interface BottomSheetProps {
  open: boolean;
  /** The accessible name, such as "Guide". */
  label: string;
  /** For the `aria-controls` of the control that opens it. */
  id?: string;
  /** Called on Esc, and for `modal` on a press outside the sheet. */
  onClose: () => void;
  /**
   * `peek` covers the lower half over a shade and leaves the picture and the
   * top bar usable above it, as the guide does. `fill` is as `peek`, but
   * takes the whole of the box it is in, with nothing behind it, as the
   * phone's guide does. `modal` is a panel over a dimmed page that keeps
   * focus until it closes, as the phone's menu does.
   */
  variant: "peek" | "fill" | "modal";
  className?: string;
  children: ReactNode;
}

/** A sheet that comes up from the bottom edge. */
export function BottomSheet({
  open,
  label,
  id,
  onClose,
  variant,
  className,
  children,
}: BottomSheetProps) {
  const modal = variant === "modal";
  const { mounted, leaving, dialogProps } = useDialog({
    open,
    label,
    id,
    onClose,
    modal,
    closeOnOutsidePress: modal,
  });
  const shown = useHeld(children, !open);
  if (!mounted) return null;

  return (
    <div className={overlay.root}>
      {/* The dim takes the presses. On the root, the rule that lets presses
          through to the picture would win over `blocking`. A press on it may
          be held until it has faded away, so its click is kept from what is
          under it then. */}
      {variant !== "fill" && (
        <div
          className={cx(
            overlay.backdrop,
            modal ? styles.dim : styles.shade,
            modal && styles.blocking,
          )}
          data-leaving={leaving || undefined}
          onPointerDown={
            modal ? (event) => swallowNextClick(event.nativeEvent) : undefined
          }
        />
      )}
      <div
        {...dialogProps}
        className={cx(overlay.panel, styles.sheet, styles[variant], className)}
      >
        {shown}
      </div>
    </div>
  );
}
