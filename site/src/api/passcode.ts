import { PASSCODE_QUERY } from "@discord-tv/shared";
import { browserMemory, browserStore, type BrowserMemory } from "./storage";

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

/** The "name=value" pairs of a query or fragment, as written. */
function pairsOf(part: string): string[] {
  return part.replace(/^[?#]/, "").split("&");
}

function readParameter(part: string): string | null {
  for (const pair of pairsOf(part)) {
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
 * The query or fragment with every `passcode=…` taken out, and the rest left
 * as it was. One left with nothing in it is dropped with its "?" or "#".
 */
function withoutPasscode(part: string): string {
  const pairs = pairsOf(part);
  const kept = pairs.filter((pair) => pair.split("=")[0] !== PASSCODE_QUERY);
  if (kept.length === pairs.length) return part;
  const rest = kept.join("&");
  // The "?" or "#" it started with.
  return rest === "" ? "" : `${part[0]}${rest}`;
}

/** The page's own address and storage, and the way to change the address. */
export interface Page {
  location: Link & { origin: string; pathname: string };
  history: Pick<History, "state" | "replaceState">;
  /** Reading it can throw, where the browser refuses storage. */
  readonly localStorage: Storage;
}

/**
 * The passcode to send with every request (D16). One in the link is kept in
 * the browser and wins over one kept earlier, so a new link replaces an old
 * passcode. With none in the link, the one kept earlier is used, so the bare
 * address opens for a friend who has been in before.
 *
 * Once kept for the next visit, the passcode is taken out of the address bar,
 * so a screen share or a copied address does not show it. That replaces the
 * address in place: no reload and no new entry in the history. A browser
 * that cannot keep it holds it only until the page closes, and then the
 * address is the only way back in, so there it stays.
 */
export function takePasscode(
  memory: Pick<BrowserMemory, "passcode" | "keepPasscode">,
  page: Page = window,
): string | null {
  const fromLink = passcodeFromLink(page.location);
  if (fromLink === null) return memory.passcode();
  memory.keepPasscode(fromLink);
  if (keptForNextVisit(page) === fromLink) hidePasscode(page);
  return fromLink;
}

/** The passcode a reload of the page would find kept, if any. */
function keptForNextVisit(page: Page): string | null {
  return browserMemory(browserStore(() => page.localStorage)).passcode();
}

function hidePasscode({ location, history }: Page): void {
  const { origin, pathname, search, hash } = location;
  try {
    // In full, as a path starting "//" would name another site.
    history.replaceState(
      history.state,
      "",
      `${origin}${pathname}${withoutPasscode(search)}${withoutPasscode(hash)}`,
    );
  } catch {
    // The browser would not have it. The address stays as it was.
  }
}
