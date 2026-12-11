import {
  SITE_CONFIG_PATH,
  siteConfigSchema,
  type SiteConfig,
} from "@discord-tv/shared";
import { browserFetch, call, type Fetch } from "./request";

/** The header on `/config` that names the build of the site that answered. */
export const SITE_VERSION_HEADER = "Site-Version";

declare global {
  interface ImportMetaEnv {
    /**
     * Which build of the site this page is, the same one the Worker names on
     * `/config`. Set by `vite.config.ts`; missing in unit tests.
     */
    readonly SITE_BUILD?: string;
  }
}

export interface LoadedSiteConfig extends SiteConfig {
  /**
   * The version of the site that answered. Missing when the Worker did not
   * name one, as a site from before it did may not.
   */
  siteVersion?: string;
}

/**
 * Whether the page should reload for the build of the site `/config` named:
 * one other than the build this page runs, that this tab has not already
 * reloaded for. A tab reloads only once for each, so that while two builds
 * are out at once, as when a deploy is still spreading, it cannot reload
 * over and over. False when `/config` named none, or this page does not
 * know its own build.
 */
export function shouldReloadFor(
  siteVersion: string | undefined,
): siteVersion is string {
  const build = import.meta.env.SITE_BUILD;
  if (!siteVersion || !build || siteVersion === build) return false;
  return !reloadedFor().includes(siteVersion);
}

/**
 * Reads the site's own `/config` from the Worker: where the home server is
 * and who the offline screen names (A4), and which version of the site is
 * out now. Null when it could not be read, which leaves the page with
 * neither.
 */
export async function loadSiteConfig(
  options: { fetch?: Fetch; timeoutMs?: number } = {},
): Promise<LoadedSiteConfig | null> {
  const { fetch: fetchImpl = browserFetch } = options;
  let siteVersion: string | null = null;
  const outcome = await call({
    ...options,
    url: SITE_CONFIG_PATH,
    schema: siteConfigSchema,
    async fetch(input, init) {
      const response = await fetchImpl(input, init);
      siteVersion = response.headers.get(SITE_VERSION_HEADER);
      return response;
    },
  });
  if (!outcome.ok) return null;
  return siteVersion ? { ...outcome.value, siteVersion } : outcome.value;
}

/** Kept in the tab for one load: the page that reloaded had nothing on. */
const NOTHING_ON_KEY = "discord-tv:reloadedWithNothingOn";
/** Kept in the tab: the builds it reloaded for, newest last, one a line. */
const RELOADED_FOR_KEY = "discord-tv:reloadedFor";
/** Enough to outlast any run of builds out at once. */
const RELOADED_FOR_KEPT = 10;

function reloadedFor(): string[] {
  try {
    return sessionStorage.getItem(RELOADED_FOR_KEY)?.split("\n") ?? [];
  } catch {
    return [];
  }
}

/**
 * Loads the page again, from the newest version of the site.
 *
 * @param nothingOn The viewer had let go of their channel, so the page that
 * loads must not start one by itself. It finds this out once, through
 * `reloadedWithNothingOn`.
 * @param siteVersion The build `/config` named, which `shouldReloadFor`
 * then turns down in this tab.
 * @param reload The browser's own, but for in tests, where it cannot be.
 */
export function reloadSite(
  { nothingOn, siteVersion }: { nothingOn: boolean; siteVersion: string },
  reload = () => location.reload(),
) {
  try {
    const builds = [...reloadedFor(), siteVersion].slice(-RELOADED_FOR_KEPT);
    sessionStorage.setItem(RELOADED_FOR_KEY, builds.join("\n"));
    if (nothingOn) sessionStorage.setItem(NOTHING_ON_KEY, "1");
  } catch {
    // Refused. The page that loads starts the last channel, as a new one
    // does, and may reload again for the same build.
  }
  reload();
}

/** True once, in the load that follows `reloadSite` with nothing on. */
export function reloadedWithNothingOn(): boolean {
  try {
    const marked = sessionStorage.getItem(NOTHING_ON_KEY) !== null;
    sessionStorage.removeItem(NOTHING_ON_KEY);
    return marked;
  } catch {
    return false;
  }
}
