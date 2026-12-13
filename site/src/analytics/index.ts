// How friends use the site, counted in Google Analytics for Firebase. Only
// `site/src/pages/` sends events, at the viewer's action, so a click and a
// shortcut count the same; the screens stay pure ("Usage" in
// docs/architecture.md).
import { initializeApp } from "firebase/app";
import {
  initializeAnalytics,
  logEvent,
  setAnalyticsCollectionEnabled,
  type Analytics,
  type GtagConfigParams,
} from "firebase/analytics";
import { z } from "zod";
import { scrub, scrubText } from "../monitoring/scrub";
import type { UsageEvent, UsageParams } from "./events";

export type { UsageEvent } from "./events";

declare global {
  interface ImportMetaEnv {
    /**
     * The Firebase web app the page counts its use in, as JSON: the
     * production environment's `FIREBASE_*` variables in `wrangler.jsonc`,
     * built in by `vite.config.ts`. Empty or missing in every other build and
     * in tests, which start nothing and send nothing to Google.
     */
    readonly FIREBASE_CONFIG?: string;
  }
}

/** A Firebase web config. Public by design: every page carries it. */
const configSchema = z.object({
  apiKey: z.string().min(1),
  authDomain: z.string().min(1),
  projectId: z.string().min(1),
  appId: z.string().min(1),
  measurementId: z.string().min(1),
});
/** The config built into the page, or null where there is none or it is incomplete. */
export function readConfig(
  text: string | undefined,
): z.infer<typeof configSchema> | null {
  if (!text) return null;
  try {
    return configSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** What Analytics is told of where the page is, and where the friend came from. */
export interface UsageAddress {
  href: string;
  referrer: string;
}

const pageAddress = (): UsageAddress => ({
  href: location.href,
  referrer: document.referrer,
});

/**
 * An address with no query or fragment, and with any passcode left in what
 * remains blanked, as Sentry blanks it: a second guard behind the first.
 */
function bare(address: string): string {
  try {
    const { origin, pathname } = new URL(address);
    return scrubText(`${origin}${pathname}`);
  } catch {
    return "";
  }
}

/** What the page tells Analytics as it starts. */
function gtagConfig({ href, referrer }: UsageAddress): GtagConfigParams {
  const config: GtagConfigParams = {
    page_location: bare(href),
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  };
  const from = referrer && bare(referrer);
  if (from) config.page_referrer = from;
  return config;
}

/** Events kept from before Analytics starts, at most. */
const MAX_WAITING = 100;

export interface Usage {
  /**
   * Starts Analytics, which loads Google's `gtag.js`, and sends what was
   * tracked before. Call it once the passcode is out of the address bar.
   * Calling it again does nothing.
   *
   * @returns Whether Analytics is on.
   */
  start: () => boolean;
  /** Counts an event. Before `start` it waits; with Analytics off it does nothing. */
  track: <E extends UsageEvent>(event: E, ...params: UsageParams<E>) => void;
}

/**
 * Counts how the page is used, in the Firebase app `configText` names. With
 * none, nothing starts, nothing is kept and nothing goes to Google.
 */
export function createUsage(
  configText: string | undefined,
  address: () => UsageAddress = pageAddress,
): Usage {
  const config = readConfig(configText);
  let analytics: Analytics | null = null;
  /** Null once started, or when there is nothing to start. */
  let waiting: [UsageEvent, object][] | null = config ? [] : null;

  function send(on: Analytics, event: UsageEvent, params: object) {
    try {
      logEvent(on, event, scrub(params));
    } catch {
      // Analytics is never a reason for the page to fail.
    }
  }

  return {
    start() {
      if (!config || waiting === null) return analytics !== null;
      const held = waiting;
      waiting = null;
      const where = address();
      // A browser that cannot keep the passcode leaves it in the address
      // bar (`takePasscode`), where Analytics could read it on a later page
      // view. Such a page is not counted. Anything scrubbing would blank
      // counts, in the path too, which is wider than `passcodeFromLink`.
      if (scrubText(where.href) !== where.href) return false;
      try {
        const started = initializeAnalytics(initializeApp(config), {
          config: gtagConfig(where),
        });
        // It waits on Analytics' own start-up, so a start-up that fails, as
        // where Google's hosts are blocked, is caught and logged by the SDK
        // rather than left for Sentry as an unhandled rejection.
        setAnalyticsCollectionEnabled(started, true);
        analytics = started;
      } catch {
        return false;
      }
      for (const [event, params] of held) send(analytics, event, params);
      return true;
    },
    track(event, ...[params]) {
      if (analytics) send(analytics, event, params ?? {});
      else if (waiting && waiting.length < MAX_WAITING) {
        waiting.push([event, params ?? {}]);
      }
    },
  };
}

const usage = createUsage(import.meta.env.FIREBASE_CONFIG);

/** Starts the page's Analytics, if it has any. See `Usage.start`. */
export const startAnalytics = usage.start;
/** Counts an event in the page's Analytics. See `Usage.track`. */
export const track = usage.track;
