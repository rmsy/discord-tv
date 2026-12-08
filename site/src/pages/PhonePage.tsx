// Stub left by ticket 9. Ticket 36 replaces the body of this file and keeps
// the props, which are what App passes.
import type { ReactNode } from "react";
import type { PhoneLayout } from "../player/PlayerScreen";

export interface PhonePageProps {
  /** It changes when the phone is turned. The page stays mounted, so the picture keeps playing. */
  layout: PhoneLayout;
}

/** The live page for the phone: `usePlayer` into `PlayerScreen`, with `touch` on. */
export function PhonePage(props: PhonePageProps): ReactNode {
  throw new Error(
    `not implemented: ticket 36 replaces PhonePage (${props.layout})`,
  );
}
