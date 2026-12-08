// Stub left by ticket 9. Ticket 24 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { PlayerActions } from "../player/PlayerScreen";

export interface ShortcutsProps {
  open: boolean;
  actions: Pick<PlayerActions, "close">;
}

/** The list of keyboard shortcuts. */
export function Shortcuts({ open }: ShortcutsProps) {
  if (!open) return null;
  return <p data-stub>Keyboard shortcuts prompt (ticket 24)</p>;
}
