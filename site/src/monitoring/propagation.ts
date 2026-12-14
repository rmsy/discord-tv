import { routes } from "@discord-tv/shared";

/**
 * The home server's routes whose requests may carry the page's trace on, as
 * `sentry-trace` and `baggage`: those the page asks with `fetch` and a
 * passcode header, which are preflighted already. The guide's window is its
 * query, and no other query may come with it or with the rest: the leave sent as the page closes puts
 * the passcode in its query so that it needs no preflight, and must get no
 * header. The picture's files, logos and the event stream get none either:
 * hls.js's requests are not traced, an `<img>` or an `EventSource` cannot
 * send a header, and the server traces none of them.
 */
const ROUTES = [
  routes.channels,
  `${routes.guide}\\?from=\\d+&to=\\d+`,
  routes.watch,
  routes.heartbeat,
  routes.leave,
].join("|");

/** Those routes at the home server's address. None until /config names it. */
let homeServerRoutes: RegExp | null = null;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * Where the home server is: the `homeServerUrl` of `/config`. Its routes may
 * carry the page's trace from the next request on. An address that is not
 * one leaves the trace with the page.
 */
export function traceToHomeServer(homeServerUrl: string): void {
  try {
    const { origin, pathname } = new URL(homeServerUrl);
    const base = origin + pathname.replace(/\/+$/, "");
    homeServerRoutes = new RegExp(`^${escape(base)}(?:${ROUTES})$`, "i");
  } catch {
    homeServerRoutes = null;
  }
}

/**
 * Whether a request to this address, written out in full, is to one of the
 * home server's routes that may carry the page's trace.
 */
export function toHomeServerRoute(url: string): boolean {
  return homeServerRoutes?.test(url) ?? false;
}
