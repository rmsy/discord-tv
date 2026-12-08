import { z } from "zod";

/** The one route the site's Worker answers itself, on the site's own origin. */
export const SITE_CONFIG_PATH = "/config";

/**
 * What `GET /config` answers, from the Worker's variables. The Worker in
 * `site/worker/index.ts` answers with this shape.
 */
export const siteConfigSchema = z.object({
  /** Who the offline screen says to reach out to (A4). */
  contactName: z.string(),
  /**
   * Where the page finds the home server. A trailing slash is taken off, so
   * an address is always this followed by a path from `routes`.
   */
  homeServerUrl: z
    .url({ protocol: /^https?$/ })
    .transform((url) => url.replace(/\/+$/, "")),
});
export type SiteConfig = z.infer<typeof siteConfigSchema>;
