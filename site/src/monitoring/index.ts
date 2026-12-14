import { PASSCODE_QUERY, routes } from "@discord-tv/shared";
import * as Sentry from "@sentry/react";
import { toHomeServerRoute } from "./propagation";
import { scrub } from "./scrub";
import { TUNNEL_PATH } from "./tunnel";

declare global {
  interface ImportMetaEnv {
    /**
     * Where the page reports its errors: the Sentry DSN of the production
     * environment in `wrangler.jsonc`, built in by `vite.config.ts`. Empty or
     * missing in every other build and in unit tests, which report nothing.
     */
    readonly SENTRY_DSN?: string;
  }
}

/**
 * Requests that get no span of their own: the picture's playlists and
 * segments, one every second or two, logos and the event stream. Their
 * breadcrumbs are kept.
 */
const UNTRACED = [routes.hls, routes.logos, routes.events].map(
  (route) => `${route}/`,
);

/**
 * Whether a request gets a span: only one made while the page loads or
 * moves, so that the heartbeat, every 10 seconds for as long as a channel
 * plays, does not send one each time, and never the picture's own files.
 */
export function traced(url: string): boolean {
  if (!Sentry.getActiveSpan()) return false;
  let path: string;
  try {
    path = `${new URL(url, location.href).pathname}/`;
  } catch {
    return true;
  }
  return !UNTRACED.some((route) => path.startsWith(route));
}

/**
 * Sentry's one trace propagation target: a request carries the page's trace
 * on to the home server only when it is to one of the home server's routes
 * and gets a span of its own, while the page loads or moves, so that the
 * server's spans join the page's trace ("One trace with the home server"
 * under the site's Monitoring in docs/architecture.md). Nothing else does, the page's own Worker included.
 *
 * Not for every request to those routes: a request with no span, such as a
 * heartbeat once the page has loaded, would carry a trace of its own marked
 * as not sampled, and the server would then keep none of it.
 *
 * Sentry has no option that decides by a function, so this is a RegExp that
 * decides in `test`. Its own pattern matches nothing, so that if Sentry ever
 * copied it rather than calling `test`, nothing would carry the trace. That
 * leans on how Sentry 11 reads its targets: it must call `test` for every
 * request, keeping no answer per address. propagation.test.ts sends the same
 * heartbeat with a span and then without one, and fails if that changes.
 * Sending the headers by hand from the home server's client, or a server that
 * takes a trace not sampled for none at all, would need neither.
 */
class HomeServerTarget extends RegExp {
  constructor() {
    // Case-insensitive already: Sentry copies one that is not, which would
    // lose `test`.
    super("(?!)", "i");
  }

  override test(url: string): boolean {
    return toHomeServerRoute(url) && traced(url);
  }
}

/**
 * Errors that are no fault of the page: a request or a `play()` given up on
 * purpose, a browser that would not start sound before the viewer touched
 * the page, which the video engine already handles, and a warning browsers
 * raise as an error.
 */
const IGNORED_ERRORS = [
  /^AbortError\b/,
  /^NotAllowedError\b/,
  /ResizeObserver loop/,
];

/**
 * Starts reporting the page's errors and page-load traces to Sentry, before
 * anything else in the page runs. Only a production build has a DSN: any
 * other build, and every test, reports nothing and never starts the SDK.
 *
 * Nothing that names a friend goes out beyond their browser and OS: no IP
 * address, cookie or body, and no header but the browser's User-Agent. The passcode is blanked from everything
 * sent, wherever it shows up, in a query or a fragment
 * ("Monitoring" in docs/architecture.md).
 *
 * @returns Whether reporting started.
 */
export function startMonitoring(
  dsn = import.meta.env.SENTRY_DSN,
  release = import.meta.env.SITE_BUILD,
): boolean {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    release,
    environment: "production",
    // The Worker forwards it, so that ad blockers let it through. No
    // cookies: the Worker forwards none, and they would only go to waste.
    tunnel: TUNNEL_PATH,
    transportOptions: { fetchOptions: { credentials: "omit" } },
    // Not the friend's language and time zone.
    integrations: (defaults) => [
      ...defaults.filter(({ name }) => name !== "CultureContext"),
      Sentry.browserTracingIntegration({
        shouldCreateSpanForRequest: traced,
        // Logos load as images and the event stream as neither fetch nor
        // XHR, so they show up only as resources of the page's load.
        ignoreResourceSpans: ["resource.img", "resource.other"],
      }),
    ],
    tracesSampleRate: 1,
    tracePropagationTargets: [new HomeServerTarget()],
    dataCollection: {
      userInfo: false,
      cookies: false,
      // The page's only headers are the browser's own User-Agent, which
      // names the browser and OS, and the Referer, the page a friend came
      // from, whose value is left out.
      httpHeaders: { request: { allow: ["User-Agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: { deny: [PASSCODE_QUERY] },
    },
    ignoreErrors: IGNORED_ERRORS,
    beforeSend: scrub,
    beforeBreadcrumb: scrub,
    beforeSendSpan: scrub,
  });
  return true;
}
