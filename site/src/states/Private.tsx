import { FullPage } from "./FullPage";

/**
 * The whole page when the home server refuses the passcode (A3). It only
 * says so: there is nowhere to type a passcode.
 */
export function Private() {
  return <FullPage heading="Sorry, Discord TV is private." />;
}
