import { z } from "zod";
import type { ChannelLogo } from "./channels";
import { routes } from "./routes";

/**
 * How the passcode travels (A2, D16). The home server checks it on every
 * route and accepts it two ways, on every route:
 *
 * - in the `Authorization` header, as `Bearer <passcode>`;
 * - in the query, as `passcode=<passcode>`.
 *
 * When a request carries both, the header is the one checked.
 *
 * Which one each kind of request uses:
 *
 * - **fetch** (`/channels`, `/guide`, `/watch` and the routes under it): the
 *   header. The one exception is a leave sent with `navigator.sendBeacon` as
 *   the page closes, which cannot set a header and uses the query.
 * - **the event stream** (`/events`): the query, because `EventSource` cannot
 *   set a header.
 * - **HLS playlists and segments** (`/hls/…`): the query, on every playlist
 *   and every segment request. A plain GET with no header needs no CORS
 *   preflight, which a header would add to every segment.
 * - **channel logos** (`/logos/…`): the query, because an `<img>` cannot set
 *   a header. `logoUrl` writes the address.
 *
 * In both places the passcode is percent-encoded the way
 * `encodeURIComponent` writes it, so any passcode survives the trip.
 */
export const passcodeSchema = z.string().min(1);

/** The query parameter that carries the passcode. */
export const PASSCODE_QUERY = "passcode";

/** The headers a fetch sends to carry the passcode. */
export function passcodeHeaders(passcode: string): { Authorization: string } {
  return { Authorization: `Bearer ${encodeURIComponent(passcode)}` };
}

/** Adds the passcode to an address that may already have a query. */
export function withPasscodeQuery(url: string, passcode: string): string {
  const fragmentAt = url.indexOf("#");
  const address = fragmentAt === -1 ? url : url.slice(0, fragmentAt);
  const fragment = fragmentAt === -1 ? "" : url.slice(fragmentAt);
  const separator = address.includes("?") ? "&" : "?";
  return `${address}${separator}${PASSCODE_QUERY}=${encodeURIComponent(passcode)}${fragment}`;
}

/**
 * The address of a channel's logo, with the passcode, for an `<img>`.
 *
 * @param homeServerUrl As the site's `/config` gives it, with no trailing slash.
 * @param id The logo's `id` from `/channels`. Its letters need no escaping.
 */
export function logoUrl(
  homeServerUrl: string,
  id: ChannelLogo["id"],
  passcode: string,
): string {
  return withPasscodeQuery(
    `${homeServerUrl}${routes.logos}/${id}.png`,
    passcode,
  );
}

/**
 * The passcode a request carries, or null when it carries none.
 *
 * @param authorization The `Authorization` header as it arrived.
 * @param query The `passcode` query parameter, already decoded by the server's
 *   URL parser.
 */
export function readPasscode(
  authorization: string | null | undefined,
  query: string | null | undefined,
): string | null {
  const bearer = /^Bearer +(\S+)$/i.exec(authorization ?? "")?.[1];
  if (bearer !== undefined) {
    try {
      return decodeURIComponent(bearer);
    } catch {
      // Not something `passcodeHeaders` wrote, so not a passcode.
      return null;
    }
  }
  return query || null;
}
