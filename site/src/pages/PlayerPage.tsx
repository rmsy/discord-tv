// Stub left by ticket 9. Ticket 32 replaces the body of this file and keeps
// the props, which are what App passes.
import type { ReactNode } from "react";

export interface PlayerPageProps {
  /** True on a touch screen, such as a tablet. It is `PlayerScreen`'s `touch`. */
  touch: boolean;
}

/** The live page for desktop: `usePlayer` into `PlayerScreen`. */
export function PlayerPage(props: PlayerPageProps): ReactNode {
  throw new Error(
    `not implemented: ticket 32 replaces PlayerPage (touch: ${props.touch})`,
  );
}
