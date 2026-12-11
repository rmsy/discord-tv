import {
  SITE_CONFIG_PATH,
  siteConfigSchema,
  type SiteConfig,
} from "@discord-tv/shared";
import { browserFetch, call, type Fetch } from "./request";

/** The header on `/config` that names the version of the site (the Worker's own). */
export const SITE_VERSION_HEADER = "Site-Version";

export interface LoadedSiteConfig extends SiteConfig {
  /**
   * The version of the site that answered. Missing when the Worker did not
   * name one, as a site from before it did, or `pnpm dev`, may not.
   */
  siteVersion?: string;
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

/**
 * Loads the page again, from the newest version of the site.
 *
 * @param nothingOn The viewer had let go of their channel, so the page that
 * loads must not start one by itself. It finds this out once, through
 * `reloadedWithNothingOn`.
 * @param reload The browser's own, but for in tests, where it cannot be.
 */
export function reloadSite(
  { nothingOn }: { nothingOn: boolean },
  reload = () => location.reload(),
) {
  if (nothingOn) {
    try {
      sessionStorage.setItem(NOTHING_ON_KEY, "1");
    } catch {
      // Refused. The page that loads starts the last channel, as a new one does.
    }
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
