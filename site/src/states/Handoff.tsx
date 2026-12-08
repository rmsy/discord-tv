// Stub left by ticket 9. Ticket 25 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.
import type { ReactNode } from "react";

export interface HandoffProps {
  /**
   * True while the page waits for a channel. When it turns false the
   * picture is ready and settles in, unless the tune failed.
   */
  tuning: boolean;
  /** True while a channel that could not be watched is being shown. */
  failed: boolean;
  /** The picture. */
  children: ReactNode;
}

/**
 * Wraps the picture so that it can settle in when a channel is ready (D4).
 * It fills the box it is in and gives its child the same room.
 */
export function Handoff({ children }: HandoffProps) {
  return children;
}
