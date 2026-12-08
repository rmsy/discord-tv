import {
  SITE_CONFIG_PATH,
  siteConfigSchema,
  type SiteConfig,
} from "@discord-tv/shared";
import { call, type Fetch } from "./request";

/**
 * Reads the site's own `/config` from the Worker: where the home server is
 * and who the offline screen names (A4). Null when it could not be read,
 * which leaves the page with neither.
 */
export async function loadSiteConfig(
  options: { fetch?: Fetch; timeoutMs?: number } = {},
): Promise<SiteConfig | null> {
  const outcome = await call({
    ...options,
    url: SITE_CONFIG_PATH,
    schema: siteConfigSchema,
  });
  return outcome.ok ? outcome.value : null;
}
