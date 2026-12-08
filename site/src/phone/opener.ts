import type { Panel, PlayerActions } from "../player/PlayerScreen";

/** What a control that opens a panel needs: which is open, and how to ask. */
export interface Opening {
  open: Panel | null;
  actions: Pick<PlayerActions, "open" | "close">;
}

/**
 * The props of a control that opens `panel`, which is drawn with `id`, and
 * closes it when it is open.
 */
export function opener(panel: Panel, id: string, { open, actions }: Opening) {
  const expanded = open === panel;
  return {
    "aria-haspopup": "dialog" as const,
    "aria-expanded": expanded,
    // A closed panel is not in the page, so there is nothing to name.
    "aria-controls": expanded ? id : undefined,
    onClick: () => (expanded ? actions.close() : actions.open(panel)),
  };
}
