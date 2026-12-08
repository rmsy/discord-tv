import { PASSCODE_QUERY } from "@discord-tv/shared";
import type { BrowserMemory } from "./storage";

/** The parts of the page's address a passcode can be in. */
export interface Link {
  /** The query, with its "?". */
  search: string;
  /** The fragment, with its "#". */
  hash: string;
}

/**
 * The passcode a link carries, as `?passcode=…` or `#passcode=…`, or null
 * when it carries none (A2). The query is read first. A link is written the
 * way the contract writes a passcode everywhere else, percent-encoded as
 * `encodeURIComponent` does, and one pasted in unencoded is read as it
 * stands. Either way a "+" is a plus, never a space.
 */
export function passcodeFromLink({ search, hash }: Link): string | null {
  return readParameter(search) ?? readParameter(hash);
}

function readParameter(part: string): string | null {
  for (const pair of part.replace(/^[?#]/, "").split("&")) {
    const [name, ...rest] = pair.split("=");
    const value = rest.join("=");
    if (name !== PASSCODE_QUERY || value === "") continue;
    try {
      return decodeURIComponent(value);
    } catch {
      // Not encoded, and holding a "%" of its own.
      return value;
    }
  }
  return null;
}

/**
 * The passcode to send with every request (D16). One in the link is kept in
 * the browser and wins over one kept earlier, so a new link replaces an old
 * passcode. With none in the link, the one kept earlier is used, so the bare
 * address opens for a friend who has been in before.
 */
export function takePasscode(
  memory: Pick<BrowserMemory, "passcode" | "keepPasscode">,
  link: Link = location,
): string | null {
  const fromLink = passcodeFromLink(link);
  if (fromLink === null) return memory.passcode();
  memory.keepPasscode(fromLink);
  return fromLink;
}
